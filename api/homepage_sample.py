"""The worked example on the website's homepage, computed by the planner itself.

The homepage shows a real plan and a real bill, not made-up figures. They are computed here,
with the same API code the site calls, and written to web/src/content/homepage-sample.json so the
homepage loads instantly without waiting for the planner. tests/test_homepage_sample.py fails if
the engine or the tariff data change and the file isn't regenerated:

    python -m api.homepage_sample
"""

from __future__ import annotations

import json
from pathlib import Path

from api.main import BillCheckRequest, PlanRequest, bill_check, plan
from bijli.samples import sample_homes

OUT = Path(__file__).resolve().parent.parent / "web" / "src" / "content" / "homepage-sample.json"

HOME = "TOU home with 5 kW of solar (Lahore)"
YEAR, MONTH = 2026, 7
CLIFF = {"utility": "LESCO", "sanctioned_load_kw": 3.0, "year": YEAR, "month": MONTH, "units": (200, 201)}


def _r(x: float, digits: int = 2) -> float:
    return round(float(x), digits)


def build() -> dict:
    home = sample_homes()[HOME]
    result = plan(PlanRequest(household=home.to_dict(), year=YEAR, month=MONTH))
    meta = result["meta"]
    tariff = meta["tariff"]
    slots = [
        {
            "time": s["time"],
            "price": _r(s["price"]),
            "peak": s["peak"],
            "solar": _r(s["solar_kw"], 3),
            "usual_load": _r(s["usual_load_kw"], 3),
            "usual_grid": _r(s["usual_import_kw"], 3),
            "plan_load": _r(s["load_kw"], 3),
            "plan_grid": _r(s["import_kw"], 3),
        }
        for s in result["slots"]
    ]
    peak_prices = sorted({s["price"] for s in slots if s["peak"]})
    other_prices = sorted({s["price"] for s in slots if not s["peak"]})

    cliff = {}
    for side, units in zip(("below", "above"), CLIFF["units"]):
        body = BillCheckRequest(utility=CLIFF["utility"], sanctioned_load_kw=CLIFF["sanctioned_load_kw"], units=units, year=YEAR, month=MONTH)
        answer = bill_check(body)
        bill = answer["bill"]
        cliff[side] = {
            "units": units,
            "class": answer["class"],
            "class_reason": answer["class_reason"],
            "energy": _r(bill["energy_charges"]),
            "payable": _r(bill["payable"]),
            "lines": [{"label": l["label"], "amount": _r(l["amount"]), "group": l["group"]} for l in bill["lines"]],
        }

    return {
        "generated_by": "python -m api.homepage_sample",
        "home": {
            "name": home.name,
            "city": home.city,
            "utility": home.utility,
            "sanctioned_load_kw": home.sanctioned_load_kw,
            "pv_kwp": home.pv_kwp,
        },
        "year": YEAR,
        "month": MONTH,
        "method": meta["method_label"],
        "tariff": {
            "id": tariff["id"],
            "source_ref": tariff["source_ref"],
            "effective_from": tariff["effective_from"],
            "source_url": tariff["source_url"],
        },
        "prices": {"peak": peak_prices[-1] if peak_prices else None, "other": other_prices[0] if other_prices else None, "peak_window": meta["peak_window"]},
        "slots": slots,
        "bills": {
            "usual": _r(result["bills"]["habits"]["net_cost"]),
            "plan": _r(result["bills"]["plan"]["net_cost"]),
            "saving": _r(result["monthly_saving_rs"]),
            "day_saving": _r(result["day"]["saving_rs"]),
            "units": {"usual": _r(result["bills"]["habits"]["billed_units"], 0), "plan": _r(result["bills"]["plan"]["billed_units"], 0)},
            "peak_units": {"usual": _r(result["bills"]["habits"]["peak_units"], 0), "plan": _r(result["bills"]["plan"]["peak_units"], 0)},
        },
        "appliances": [
            {"name": a.name, "quantity": a.quantity, "power_w": a.power_w, "role": a.role, "run": a.run}
            for a in home.appliances
        ],
        "moved": [
            {"name": i["name"], "usual": i["usual_text"], "planned": i["planned_text"], "saving": _r(i["saving_rs"]), "reason": i["reason"]}
            for i in result["items"]
            if i["moved"]
        ],
        "actions": [{"title": a["title"], "when": a["when"], "reason": a["reason"]} for a in result["actions"]],
        "cliff": {
            "utility": CLIFF["utility"],
            "sanctioned_load_kw": CLIFF["sanctioned_load_kw"],
            **cliff,
            "difference": _r(cliff["above"]["payable"] - cliff["below"]["payable"]),
        },
        "estimate_notice": meta["estimate_notice"],
    }


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(build(), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
