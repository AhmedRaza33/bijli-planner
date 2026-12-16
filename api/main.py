"""The website's backend: FastAPI over the bijli engine.

Run:  python -m uvicorn api.main:app --port 8000
Then open http://localhost:8000 (after building the site: cd web && npm run build).

Households stay in the browser (localStorage) and are sent with each
request, so planning needs no account. Saving a home to the server files
it under the browser's random id (the X-Client-Id header), and only that
browser can list it. Admin routes need a token: set ADMIN_TOKENS to
"name:token,name:token"; without it, two random tokens are written to
local_data/admin_tokens.json on first start. There are no default passwords.
"""

from __future__ import annotations

import hmac
import json
import os
import re
import secrets
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from bijli.calibration import calibrate
from bijli.db import make_engine, seed_reference, session_factory
from bijli.models.appliances import appliance_library
from bijli.models.battery import SETUP_LABELS
from bijli.models.household import CLASS_CHOICES, EXPORT_MODES, ROLES, RUN_MODES, UTILITY_NAMES, UTILITIES, Household, check_household
from bijli.models.solar import SCENARIOS, cities
from bijli.optimize import METHOD_INFO
from bijli.optimize.graph import dijkstra_counterexample
from bijli.optimize.np_hard import partition_day, partition_dp, plan_fits
from bijli.planner import DEFAULT_METHOD, SLOT_CHOICES, plan_day
from bijli.samples import sample_homes
from bijli.slab_guard import GREEDY_COUNTEREXAMPLE, cover_dp, cover_greedy
from bijli.storage import Store
from bijli.tariffs import repository
from bijli.tariffs.admin import TariffWorkflow, WorkflowError, cross_check, diff
from bijli.tariffs.bill import BillSettings, MonthlyUsage, compute_bill, resolve_consumer_class
from bijli.text import find_tariff_rows, search_appliances
from bijli.whatif import CHANGES, what_if

from .serialize import ESTIMATE_NOTICE, bill_json, chemistry_defaults, plan_json, tariff_json, whatif_json

ROOT = Path(__file__).resolve().parent.parent
LOCATIONS = json.loads((repository.DATA_DIR / "locations.json").read_text(encoding="utf-8"))["locations"]
DIST = Path(os.environ.get("BIJLI_WEB_DIST", ROOT / "web" / "dist"))
BENCHMARKS = ROOT / "docs" / "benchmarks" / "results.json"
CLIENT_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")

ASSUMPTIONS = [
    {"code": "A2", "text": "A home is billed as protected if it used 200 units or less in each of the last 6 months (commonly applied; not restated in the SRO)."},
    {"code": "A13", "text": "The day is planned in one-hour slots by default; 15- and 30-minute slots are available."},
    {"code": "B1", "text": "Battery defaults (Victron Energy, 2015): lead-acid 80% round trip, 50% usable, 400 cycles; LiFePO4 95%, 80%, 3,000 cycles."},
    {"code": "B2", "text": "Charge and discharge power default to 0.15C and 0.5C for lead-acid, 0.5C and 1C for lithium. Enter your inverter's limits."},
    {"code": "B3", "text": "The inverter draws 40 W all day when idle (not on the datasheets); replace it with your manual's figure."},
    {"code": "B4", "text": "Current habits run the battery on the inverter's usual rule: a UPS recharges from the grid and runs only in outages; a hybrid uses solar, then battery, then grid."},
    {"code": "T1", "text": "A room's temperature relaxes toward the outdoors with a 4-hour time constant."},
    {"code": "T2", "text": "An inverter AC can draw about 30% above its average running power when cooling hard; a fixed-speed one can't."},
    {"code": "S1", "text": "Each 1 C higher on an AC saves about 6% of its energy (Bureau of Energy Efficiency, India; not verified for Pakistan)."},
    {"code": "S2", "text": "A comfort point is worth Rs 100 a month to the household unless changed in the settings."},
    {"code": "W1", "text": "Solar comes from PVGIS 5.3 averages (ERA5 2019-2023, 20 deg tilt facing south, 14% losses); hazy and clear days are the 10th and 90th percentile days."},
]
SOURCES = [
    {"what": "Tariff rates", "ref": "SRO 279(I)/2026, NEPRA uniform tariff, notified 12 Feb 2026", "url": "https://ke.com.pk/wp-content/uploads/2026/02/SRO-279I-dated-Feb-12-2026-2.pdf"},
    {"what": "Quarterly adjustment and export rates", "ref": "SRO 2356(I)/2026, 9 Dec 2026", "url": "https://ke.com.pk/wp-content/uploads/2026/12/SRO-2356I-2026-Dated-09-12-2026.pdf"},
    {"what": "Solar output and temperatures", "ref": "PVGIS 5.3, European Commission JRC", "url": "https://re.jrc.ec.europa.eu/pvg_tools/en/"},
    {"what": "Battery parameters", "ref": "Victron Energy, Battery technology comparison, 2015", "url": "https://www.victronenergy.com/"},
]


# --- app state -----------------------------------------------------------------------------------


class State:
    store: Store
    workflow: TariffWorkflow
    admins: dict[str, str]  # token -> name


state = State()


def load_admins() -> dict[str, str]:
    spec = os.environ.get("ADMIN_TOKENS", "").strip()
    pairs: list[tuple[str, str]] = []
    if spec:
        for part in spec.split(","):
            name, _, token = part.partition(":")
            if name.strip() and len(token.strip()) >= 16:
                pairs.append((name.strip(), token.strip()))
    else:
        path = repository.local_dir() / "admin_tokens.json"
        if path.exists():
            pairs = [(a["name"], a["token"]) for a in json.loads(path.read_text(encoding="utf-8"))]
        else:
            pairs = [("admin-a", secrets.token_urlsafe(24)), ("admin-b", secrets.token_urlsafe(24))]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps([{"name": n, "token": t} for n, t in pairs], indent=2), encoding="utf-8")
            print(f"Admin tokens for this installation were written to {path}")
    return {token: name for name, token in pairs}


@asynccontextmanager
async def lifespan(app: FastAPI):
    engine = make_engine()
    with session_factory(engine)() as session:
        seed_reference(session)
    engine.dispose()
    state.store = Store(os.environ.get("DATABASE_URL") or None)
    state.workflow = TariffWorkflow()
    state.admins = load_admins()
    yield
    state.store.close()


app = FastAPI(title="Bijli planner", version="1.0.0", lifespan=lifespan)


@app.exception_handler(LookupError)
async def _not_found(_: Request, error: LookupError):
    return JSONResponse(status_code=404, content={"detail": str(error).strip("'\"")})


@app.exception_handler(WorkflowError)
async def _workflow(_: Request, error: WorkflowError):
    return JSONResponse(status_code=409, content={"detail": str(error)})


# --- helpers -------------------------------------------------------------------------------------


def household_from(data: dict) -> Household:
    try:
        home = Household.from_dict(data)
    except (TypeError, ValueError, KeyError) as error:
        raise HTTPException(422, f"Can't read the household: {error}") from error
    problems = check_household(home)
    if problems:
        raise HTTPException(422, {"problems": problems})
    return home


def client(x_client_id: str | None = Header(default=None)) -> Store:
    if not x_client_id or not CLIENT_ID.match(x_client_id):
        raise HTTPException(400, "Send an X-Client-Id header: a random id this browser keeps.")
    return state.store.for_owner(x_client_id)


def admin(authorization: str | None = Header(default=None)) -> str:
    token = (authorization or "").removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(401, "Admin token required.")
    for known, name in state.admins.items():
        if hmac.compare_digest(token.encode(), known.encode()):
            return name
    raise HTTPException(401, "That admin token isn't recognised.")


# --- request bodies ------------------------------------------------------------------------------


class PlanRequest(BaseModel):
    household: dict[str, Any]
    year: int = Field(ge=2026, le=2100)
    month: int = Field(ge=1, le=12)
    scenario: str = "typical"
    method: str = DEFAULT_METHOD
    slot_minutes: int = 60
    outage_day: bool = True


class RunRequest(BaseModel):
    year: int = Field(ge=2026, le=2100)
    month: int = Field(ge=1, le=12)
    scenario: str = "typical"
    method: str = DEFAULT_METHOD
    slot_minutes: int = 60
    outage_day: bool = True


class HouseholdRequest(BaseModel):
    household: dict[str, Any]


class WhatIfRequest(BaseModel):
    household: dict[str, Any]
    change: dict[str, Any]
    year: int = Field(ge=2026, le=2100)
    month: int = Field(ge=1, le=12)
    months: int = Field(default=12, ge=1, le=12)


class BillCheckRequest(BaseModel):
    utility: str
    consumer_class: str = "auto"
    sanctioned_load_kw: float = Field(gt=0, le=1000)
    phase: int = 1
    units: float = Field(ge=0, le=100000)
    peak_units: float | None = Field(default=None, ge=0)
    export_units: float = Field(default=0, ge=0)
    export_mode: str = "none"
    year: int = Field(ge=2026, le=2100)
    month: int = Field(ge=1, le=12)
    filer: bool = True
    fca_rs_per_kwh: float | None = None


class DraftRequest(BaseModel):
    tariff: dict[str, Any]
    base_id: str | None = None


class VerifyRequest(BaseModel):
    checked_against_source: bool


class TextRequest(BaseModel):
    text: str = Field(max_length=500_000)


# --- public API ----------------------------------------------------------------------------------


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.get("/api/meta")
def meta() -> dict:
    return {
        "cities": cities(),
        "locations": [{"name": l["name"], "default_utility": l.get("default_utility")} for l in LOCATIONS],
        "utilities": [{"code": code, "name": UTILITY_NAMES[code], "group": group} for code, group in UTILITIES.items()],
        "roles": ROLES,
        "run_modes": RUN_MODES,
        "export_modes": EXPORT_MODES,
        "class_choices": CLASS_CHOICES,
        "scenarios": SCENARIOS,
        "methods": METHOD_INFO,
        "default_method": DEFAULT_METHOD,
        "slot_choices": SLOT_CHOICES,
        "appliances": [asdict(t) for t in appliance_library().values()],
        "tariffs": [tariff_json(v) for v in repository.tariff_versions()],
        "chemistry": chemistry_defaults(),
        "setups": SETUP_LABELS,
        "whatif_changes": CHANGES,
        "assumptions": ASSUMPTIONS,
        "sources": SOURCES,
        "estimate_notice": ESTIMATE_NOTICE,
    }


@app.get("/api/samples")
def samples() -> list[dict]:
    return [home.to_dict() for home in sample_homes().values()]


@app.get("/api/appliances/search")
def appliance_search(q: str = "", limit: int = 6) -> list[dict]:
    return [asdict(m) for m in search_appliances(q[:80], limit=max(1, min(limit, 20)))]


@app.post("/api/check")
def check(body: HouseholdRequest) -> dict:
    try:
        home = Household.from_dict(body.household)
    except (TypeError, ValueError, KeyError) as error:
        return {"problems": [f"Can't read the household: {error}"]}
    return {"problems": check_household(home)}


@app.post("/api/plan")
def plan(body: PlanRequest) -> dict:
    home = household_from(body.household)
    if body.method not in METHOD_INFO or body.method == "brute_force":
        raise HTTPException(422, f"Choose a method from {', '.join(m for m in METHOD_INFO if m != 'brute_force')}.")
    if body.slot_minutes not in SLOT_CHOICES or body.scenario not in SCENARIOS:
        raise HTTPException(422, "Unknown slot length or weather scenario.")
    if body.method in ("simplex", "bnb") and body.slot_minutes < 60:
        raise HTTPException(422, "Our own simplex and branch and bound are teaching versions: use them with one-hour slots.")
    result = plan_day(home, body.year, body.month, body.scenario, body.method, slot_minutes=body.slot_minutes, outage_day=body.outage_day)
    return plan_json(result)


@app.post("/api/calibrate")
def calibration(body: HouseholdRequest) -> list[dict]:
    home = household_from(body.household)
    return [asdict(c) | {"billed_per_day": c.billed_per_day, "estimated_per_day": c.estimated_per_day} for c in calibrate(home).values()]


@app.post("/api/bill-check")
def bill_check(body: BillCheckRequest) -> dict:
    if body.utility not in UTILITIES:
        raise HTTPException(422, "Unknown utility.")
    tariff = repository.tariff_for(body.year, body.month)
    cls, reason = resolve_consumer_class(body.sanctioned_load_kw, body.consumer_class, [int(body.units)] * tariff.protected_months, tariff)
    if body.consumer_class == "auto" and cls != "tou":
        reason += " (Assumes your last six months were like this one.)"
    if cls == "tou" and body.peak_units is None:
        raise HTTPException(422, "Time-of-use meters show peak and off-peak units: enter the peak units too.")
    usage = MonthlyUsage(body.year, body.month, body.units, body.export_units, body.peak_units or 0.0)
    settings = BillSettings(UTILITIES[body.utility], cls, body.sanctioned_load_kw, body.phase, body.export_mode, body.filer, body.fca_rs_per_kwh)
    return {"bill": bill_json(compute_bill(usage, settings, tariff)), "class": cls, "class_reason": reason, "tariff": tariff_json(tariff)}


@app.post("/api/whatif")
def whatif(body: WhatIfRequest) -> dict:
    home = household_from(body.household)
    try:
        result = what_if(home, body.change, body.year, body.month, body.months)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return whatif_json(result)


@app.get("/api/algorithms")
def algorithms() -> dict:
    ex = GREEDY_COUNTEREXAMPLE
    dp, greedy = cover_dp(ex["units"], ex["comfort"], ex["need"]), cover_greedy(ex["units"], ex["comfort"], ex["need"])
    numbers = [3, 1, 1, 2, 2, 1]
    fits, first = plan_fits(numbers)
    day = partition_day(numbers)
    return {
        "dijkstra": dijkstra_counterexample(),
        "cover": {**ex, "dp_choice": dp.chosen, "greedy_choice": greedy.chosen},
        "partition": {"numbers": numbers, "limit_kw": day.import_limit_kw, "fits": fits, "slot_1": first, "dp": partition_dp(numbers)},
        "benchmarks": json.loads(BENCHMARKS.read_text(encoding="utf-8")) if BENCHMARKS.exists() else None,
    }


# --- saved homes (per browser) -------------------------------------------------------------------


@app.get("/api/households")
def list_households(store: Store = Depends(client)) -> list[dict]:
    return store.list_households()


@app.post("/api/households")
def save_household(body: HouseholdRequest, store: Store = Depends(client)) -> dict:
    return {"id": store.save_household(household_from(body.household))}


@app.get("/api/households/{household_id}")
def load_household(household_id: int, store: Store = Depends(client)) -> dict:
    try:
        return store.load_household(household_id).to_dict()
    except KeyError as error:
        raise HTTPException(404, "No such saved home.") from error


@app.delete("/api/households/{household_id}")
def delete_household(household_id: int, store: Store = Depends(client)) -> dict:
    try:
        store.delete_household(household_id)
    except KeyError as error:
        raise HTTPException(404, "No such saved home.") from error
    return {"deleted": household_id}


@app.post("/api/households/{household_id}/runs")
def save_run(household_id: int, body: RunRequest, store: Store = Depends(client)) -> dict:
    try:
        home = store.load_household(household_id)
    except KeyError as error:
        raise HTTPException(404, "No such saved home.") from error
    result = plan_day(home, body.year, body.month, body.scenario, body.method, slot_minutes=body.slot_minutes, outage_day=body.outage_day)
    return {"id": store.save_run(household_id, result, home)}


@app.get("/api/households/{household_id}/runs")
def list_runs(household_id: int, store: Store = Depends(client)) -> list[dict]:
    try:
        return store.list_runs(household_id)
    except KeyError as error:
        raise HTTPException(404, "No such saved home.") from error


# --- admin: tariff workflow ----------------------------------------------------------------------


def draft_json(d) -> dict:
    return {"id": d.id, "status": d.status, "created_by": d.created_by, "verified_by": d.verified_by, "problems": d.problems,
            "history": [e.__dict__ for e in d.history], "tariff": d.tariff}


@app.get("/api/admin/me")
def admin_me(name: str = Depends(admin)) -> dict:
    return {"name": name}


@app.get("/api/admin/drafts")
def drafts(name: str = Depends(admin)) -> list[dict]:
    return [draft_json(d) for d in state.workflow.list()]


@app.get("/api/admin/tariffs/{version_id}")
def raw_tariff(version_id: str, name: str = Depends(admin)) -> dict:
    return repository.raw_tariff(version_id)


@app.post("/api/admin/drafts")
def create_draft(body: DraftRequest, name: str = Depends(admin)) -> dict:
    return draft_json(state.workflow.create(body.tariff, by=name, base_id=body.base_id))


@app.put("/api/admin/drafts/{version_id}")
def edit_draft(version_id: str, body: DraftRequest, name: str = Depends(admin)) -> dict:
    return draft_json(state.workflow.edit(version_id, body.tariff, by=name))


@app.post("/api/admin/drafts/{version_id}/validate")
def validate_draft(version_id: str, name: str = Depends(admin)) -> dict:
    return draft_json(state.workflow.validate(version_id, by=name))


@app.post("/api/admin/drafts/{version_id}/verify")
def verify_draft(version_id: str, body: VerifyRequest, name: str = Depends(admin)) -> dict:
    return draft_json(state.workflow.verify(version_id, by=name, checked_against_source=body.checked_against_source))


@app.post("/api/admin/drafts/{version_id}/publish")
def publish_draft(version_id: str, name: str = Depends(admin)) -> dict:
    draft = state.workflow.publish(version_id, by=name)
    with state.store.Session() as session:
        seed_reference(session)
    return draft_json(draft)


@app.get("/api/admin/drafts/{version_id}/diff")
def draft_diff(version_id: str, against: str, name: str = Depends(admin)) -> list[dict]:
    draft = state.workflow.get(version_id)
    return [{"path": p, "old": a, "new": b} for p, a, b in diff(repository.raw_tariff(against), draft.tariff) if p not in ("status", "verified_note")]


@app.post("/api/admin/drafts/{version_id}/cross-check")
def draft_cross_check(version_id: str, body: TextRequest, name: str = Depends(admin)) -> list[dict]:
    return cross_check(state.workflow.get(version_id).tariff, body.text)


@app.post("/api/admin/sro-rows")
def sro_rows(body: TextRequest, name: str = Depends(admin)) -> list[dict]:
    return [asdict(r) for r in find_tariff_rows(body.text)]


# --- the website ---------------------------------------------------------------------------------

if (DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")


@app.get("/{path:path}", include_in_schema=False)
def site(path: str):
    if path.startswith("api/"):
        raise HTTPException(404, "No such API route.")
    file = (DIST / path).resolve()
    if path and file.is_file() and DIST.resolve() in file.parents:
        return FileResponse(file)
    index = DIST / "index.html"
    if not index.exists():
        return JSONResponse({"detail": "The website isn't built yet: run `npm run build` in web/. The API is at /api and /docs."}, status_code=503)
    return FileResponse(index)
