"""The planner API, end to end with a temporary database."""

import pytest
from fastapi.testclient import TestClient

from bijli.samples import sample_homes
from bijli.tariffs import repository

AYESHA, BILAL = "ayesha-token-0123456789", "bilal-token-0123456789"
CLIENT = {"X-Client-Id": "test-browser-0001"}


@pytest.fixture(scope="module")
def api(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("api")
    mp = pytest.MonkeyPatch()
    mp.setenv("BIJLI_LOCAL_DATA", str(tmp))
    mp.setenv("DATABASE_URL", f"sqlite:///{(tmp / 'test.db').as_posix()}")
    mp.setenv("ADMIN_TOKENS", f"ayesha:{AYESHA},bilal:{BILAL}")
    repository.refresh()
    from api.main import app

    with TestClient(app) as client:
        yield client
    mp.undo()
    repository.refresh()


def home(name="TOU home with 5 kW of solar (Lahore)"):
    return sample_homes()[name].to_dict()


def test_the_api_serves_no_website(api):
    # The website is the Next.js app in web/; the API only points to its own documentation.
    assert api.get("/").json()["docs"] == "/docs"
    assert api.get("/plan").status_code == 404
    assert api.get("/api/no-such-route").status_code == 404


def test_meta_lists_everything_the_wizard_needs(api):
    meta = api.get("/api/meta").json()
    assert "Lahore" in meta["cities"] and meta["default_method"] == "milp"
    assert any(a["id"] == "water_motor" for a in meta["appliances"])
    assert meta["tariffs"][0]["source_ref"] and meta["estimate_notice"]
    assert {a["code"] for a in meta["assumptions"]} >= {"A2", "B1", "S1"}


def test_plan_round_trip(api):
    r = api.post("/api/plan", json={"household": home(), "year": 2026, "month": 12})
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan["meta"]["status"] == "optimal" and len(plan["slots"]) == 24
    assert plan["violations"] == [] and plan["monthly_saving_rs"] > 0
    assert plan["bills"]["plan"]["net_cost"] < plan["bills"]["habits"]["net_cost"]
    assert all(s["marginal_value"] is not None for s in plan["slots"])
    assert any(i["moved"] for i in plan["items"])


def test_plan_with_battery_outages_and_quarter_hours(api):
    r = api.post("/api/plan", json={"household": home("Hybrid home with a lithium battery (Karachi)"), "year": 2026, "month": 7, "slot_minutes": 15})
    plan = r.json()
    assert r.status_code == 200 and len(plan["slots"]) == 96
    assert plan["battery"]["capacity_kwh"] == 5.0 and plan["meta"]["has_outages"]
    assert any(not s["grid_on"] for s in plan["slots"])
    assert {a["kind"] for a in plan["actions"]} & {"charge", "discharge", "reserve"}


def test_bad_inputs_are_explained(api):
    bad = home() | {"sanctioned_load_kw": -1}
    r = api.post("/api/plan", json={"household": bad, "year": 2026, "month": 12})
    assert r.status_code == 422 and r.json()["detail"]["problems"]
    assert api.post("/api/plan", json={"household": home(), "year": 2026, "month": 12, "method": "quantum"}).status_code == 422
    assert api.post("/api/plan", json={"household": home(), "year": 2026, "month": 13}).status_code == 422


def test_month_without_a_tariff_is_a_clear_404(api):
    r = api.post("/api/plan", json={"household": home(), "year": 2026, "month": 1})
    assert r.status_code == 404 and "tariff" in r.json()["detail"]


def test_quick_bill_check(api):
    r = api.post("/api/bill-check", json={"utility": "LESCO", "sanctioned_load_kw": 3, "units": 250, "year": 2026, "month": 12})
    body = r.json()
    assert r.status_code == 200 and body["class"] == "unprotected" and body["bill"]["billed_units"] == 250
    tou = api.post("/api/bill-check", json={"utility": "LESCO", "sanctioned_load_kw": 7, "units": 600, "year": 2026, "month": 12})
    assert tou.status_code == 422


def test_whatif_and_calibration(api):
    r = api.post("/api/whatif", json={"household": home(), "change": {"kind": "panels", "add_kwp": 2}, "year": 2026, "month": 12, "months": 2})
    assert r.status_code == 200 and r.json()["annual_saving"] > 0
    assert api.post("/api/whatif", json={"household": home(), "change": {"kind": "wind"}, "year": 2026, "month": 12}).status_code == 422
    seasons = api.post("/api/calibrate", json={"household": home()}).json()
    assert {s["season"] for s in seasons} == {"summer", "winter"}


def test_search_and_algorithms(api):
    assert api.get("/api/appliances/search", params={"q": "geezer"}).json()[0]["type_id"] == "geyser_electric"
    demo = api.get("/api/algorithms").json()
    assert demo["dijkstra"]["dijkstra"]["cost"] > demo["dijkstra"]["dag"]["cost"]
    assert demo["cover"]["dp_choice"] == [1, 2] and demo["partition"]["fits"]


def test_saved_homes_are_private_to_each_browser(api):
    assert api.get("/api/households").status_code == 400
    saved = api.post("/api/households", json={"household": home()}, headers=CLIENT).json()["id"]
    other = {"X-Client-Id": "another-browser-02"}
    assert api.get("/api/households", headers=other).json() == []
    assert api.get(f"/api/households/{saved}", headers=other).status_code == 404
    assert api.get(f"/api/households/{saved}", headers=CLIENT).json()["name"] == home()["name"]
    run = api.post(f"/api/households/{saved}/runs", json={"year": 2026, "month": 12}, headers=CLIENT)
    assert run.status_code == 200
    runs = api.get(f"/api/households/{saved}/runs", headers=CLIENT).json()
    assert len(runs) == 1 and runs[0]["tariff_version_id"] == "CY2026-SRO279"
    assert api.delete(f"/api/households/{saved}", headers=CLIENT).status_code == 200
    assert api.get("/api/households", headers=CLIENT).json() == []


def test_admin_routes_need_a_token_and_two_people(api):
    assert api.get("/api/admin/drafts").status_code == 401
    wrong = api.get("/api/admin/drafts", headers={"Authorization": "Bearer wrong"})
    assert wrong.status_code == 401 and "recognised" in wrong.json()["detail"]
    a, b = {"Authorization": f"Bearer {AYESHA}"}, {"Authorization": f"Bearer {BILAL}"}
    assert api.get("/api/admin/me", headers=a).json() == {"name": "ayesha"}
    tariff = {"id": "CY2027-API1", "name": "API test", "source_ref": "SRO test", "effective_from": "2027-03-01", "notified_on": "2027-02-20"}
    created = api.post("/api/admin/drafts", json={"tariff": tariff, "base_id": "CY2026-SRO279"}, headers=a)
    assert created.status_code == 200 and created.json()["created_by"] == "ayesha"
    assert api.post("/api/admin/drafts/CY2027-API1/validate", headers=a).json()["status"] == "validated"
    assert api.post("/api/admin/drafts/CY2027-API1/verify", json={"checked_against_source": True}, headers=a).status_code == 409
    assert api.post("/api/admin/drafts/CY2027-API1/verify", json={"checked_against_source": True}, headers=b).json()["status"] == "verified"
    diff = api.get("/api/admin/drafts/CY2027-API1/diff", params={"against": "CY2026-SRO279"}, headers=b).json()
    assert {d["path"] for d in diff} >= {"id", "effective_from"}
    assert api.post("/api/admin/drafts/CY2027-API1/publish", headers=b).json()["status"] == "published"
    assert any(t["id"] == "CY2027-API1" for t in api.get("/api/meta").json()["tariffs"])
    rows = api.post("/api/admin/sro-rows", json={"text": "001-100 Units  275  22.44"}, headers=a).json()
    assert rows[0]["numbers"] == [275.0, 22.44]


def test_unknown_api_routes_are_404(api):
    assert api.get("/api/nothing-here").status_code == 404
