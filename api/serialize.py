"""Plans, bills and the rest as plain JSON for the website."""

from __future__ import annotations

import math
from dataclasses import asdict

import numpy as np

from bijli.models.battery import CHEMISTRY, SETUP_LABELS
from bijli.optimize import METHOD_INFO
from bijli.planner import DayPlan, clock
from bijli.tariffs.bill import Bill, MonthlyUsage
from bijli.tariffs.repository import TariffVersion

ESTIMATE_NOTICE = (
    "These are estimates from your appliance list, your past bills and typical weather, not meter readings. "
    "Your real bill will differ, especially if your usage changes."
)


def num(x, digits: int = 4):
    """A float rounded for JSON; infinities and NaN become null."""
    if x is None:
        return None
    x = float(x)
    if math.isnan(x) or math.isinf(x):
        return None
    return round(x, digits)


def arr(values, digits: int = 4) -> list:
    return [num(v, digits) for v in np.asarray(values, dtype=float)]


def tariff_json(v: TariffVersion) -> dict:
    return {
        "id": v.id, "name": v.name, "source_ref": v.source_ref, "source_url": v.source_url,
        "notified_on": v.notified_on.isoformat() if v.notified_on else None,
        "effective_from": v.effective_from.isoformat(), "effective_to": v.effective_to.isoformat() if v.effective_to else None,
        "review_after": v.review_after.isoformat() if v.review_after else None, "status": v.status,
    }


def bill_json(b: Bill) -> dict:
    return {
        "tariff_id": b.tariff_id, "consumer_class": b.consumer_class, "billed_units": b.billed_units, "peak_units": b.peak_units,
        "offpeak_units": b.offpeak_units, "energy_charges": num(b.energy_charges, 2), "fixed_charges": num(b.fixed_charges, 2),
        "adjustments": num(b.adjustments, 2), "taxes": num(b.taxes, 2), "payable": num(b.payable, 2),
        "export_credit": num(b.export_credit, 2), "net_cost": num(b.net_cost, 2), "is_estimate": b.is_estimate,
        "lines": [{"group": l.group, "label": l.label, "amount": num(l.amount, 2), "note": l.note} for l in b.lines],
        "warnings": list(b.warnings),
    }


def usage_json(u: MonthlyUsage) -> dict:
    return {k: num(v, 3) if isinstance(v, float) else v for k, v in asdict(u).items()}


def plan_json(plan: DayPlan) -> dict:
    p, f, base, prices = plan.problem, plan.plan_flows, plan.baseline_flows, plan.prices
    dt = p.slot_hours
    marginal = plan.marginal_value
    habit_battery = plan.baseline_battery
    slots = []
    for t in range(p.T):
        slots.append({
            "t": t,
            "time": clock(t * dt),
            "solar_kw": num(f.solar_kw[t]),
            "fixed_kw": num(f.fixed_kw[t]),
            "flexible_kw": num(f.flexible_kw[t]),
            "thermal_kw": num(f.thermal_kw[t]),
            "load_kw": num(f.load_kw[t]),
            "import_kw": num(f.import_kw[t]),
            "export_kw": num(f.export_kw[t]),
            "curtailed_kw": num(f.curtailed_kw[t]),
            "charge_kw": num(f.charge_kw[t]),
            "discharge_kw": num(f.discharge_kw[t]),
            "battery_kwh": None if f.battery_kwh is None else num(f.battery_kwh[t + 1]),
            "unserved_kw": num(f.unserved_kw[t]),
            "price": num(prices.import_price[t], 2),
            "peak": bool(prices.peak_fraction[t] > 0.5),
            "grid_on": bool(p.on[t] > 0.5),
            "marginal_value": None if marginal is None else num(marginal[t], 2),
            "usual_load_kw": num(base.load_kw[t]),
            "usual_import_kw": num(base.import_kw[t]),
            "usual_battery_kwh": None if base.battery_kwh is None else num(base.battery_kwh[t + 1]),
        })
    battery = None
    if plan.battery_info is not None and p.battery is not None:
        info = plan.battery_info
        battery = {
            "capacity_kwh": p.battery.capacity_kwh, "min_kwh": num(p.battery.min_kwh), "floor_kwh": num(p.battery.floor_kwh),
            "max_kwh": num(p.battery.max_kwh), "mode": p.battery.mode, "mode_label": SETUP_LABELS[p.battery.mode],
            "start_kwh": num(f.battery_kwh[0]) if f.battery_kwh is not None else None,
            "usual_start_kwh": num(habit_battery.level_kwh[0]) if habit_battery is not None else None,
            "round_trip_ac": num(info["ac_round_trip"], 3), "wear_rs_per_kwh": num(info["wear_rs_per_kwh"], 2),
            "defaults_used": info["defaults_used"], "charge_kwh": num(f.charge_kwh, 3), "discharge_kwh": num(f.discharge_kwh, 3),
        }
    rooms = [
        {
            "key": key, "name": r["name"], "outdoor_c": arr(r["outdoor_c"], 2), "usual_c": arr(r["usual_c"][1:], 2),
            "plan_c": arr(r["plan_c"][1:], 2), "comfort_max_c": arr(r["comfort_max_c"], 2),
            "usual_kw": arr(r["usual_kw"], 3), "plan_kw": arr(r["plan_kw"], 3),
        }
        for key, r in plan.rooms.items()
    ]
    guard = None
    if plan.guard is not None:
        g = plan.guard
        guard = {
            "units": g.units, "limit": g.limit, "need": g.need, "bill_now": num(g.bill_now, 2), "bill_after": num(g.bill_after, 2),
            "saving_rs": num(g.saving_rs, 2), "comfort": g.comfort, "comfort_rs": num(g.comfort_rs, 2), "worth_it": g.worth_it,
            "greedy_comfort": g.greedy_comfort, "cells": g.cells, "message": g.message, "point_rs": g.point_rs,
            "assumptions": g.assumptions,
            "actions": [asdict(a) | {"chosen": a in g.chosen} for a in g.actions],
        }
    info = METHOD_INFO[plan.method]
    return {
        "meta": {
            "home_name": plan.home_name, "year": plan.year, "month": plan.month, "days": plan.days, "scenario": plan.scenario,
            "method": plan.method, "method_label": info["label"], "exact": info["exact"], "status": plan.schedule.status,
            "solve_ms": num(plan.schedule.solve_ms, 1), "slot_minutes": plan.slot_minutes, "T": p.T,
            "tariff": tariff_json(plan.tariff), "billing_class": plan.billing_class, "class_reason": plan.class_reason,
            "k": num(plan.k, 3), "k_note": plan.k_note, "outage_day": plan.outage_day, "outage_share": num(plan.outage_share, 3),
            "has_outages": bool(p.has_outages), "prices_note": prices.note, "export_basis": prices.export_basis,
            "peak_window": list(prices.peak_window), "export_credit": num(prices.export_credit, 2),
            "estimate_notice": ESTIMATE_NOTICE, "stats": {k: v for k, v in plan.schedule.stats.items() if isinstance(v, (int, float, str))},
        },
        "slots": slots,
        "items": [asdict(i) for i in plan.items],
        "actions": [asdict(a) for a in plan.actions],
        "bills": {
            "habits": bill_json(plan.bill_baseline), "plan": bill_json(plan.bill_plan),
            "plan_range": list(plan.plan_bill_range) if plan.plan_bill_range else None,
        },
        "usage": {"habits": usage_json(plan.usage_baseline), "plan": usage_json(plan.usage_plan)},
        "day": {
            "habits_cost_rs": num(base.cost_rs, 2), "plan_cost_rs": num(f.cost_rs, 2), "saving_rs": num(plan.daily_saving_rs, 2),
            "solar_kwh": num(f.solar_kwh, 3), "self_use_kwh": num(f.self_use_kwh, 3), "import_kwh": num(f.import_kwh, 3),
            "export_kwh": num(f.export_kwh, 3), "load_kwh": num(f.load_kwh, 3), "usual_import_kwh": num(base.import_kwh, 3),
            "unserved_kwh": num(f.unserved_kwh, 3), "max_import_kw": num(f.max_import_kw, 3),
        },
        "monthly_saving_rs": num(plan.monthly_saving_rs, 2),
        "objective": {"plan": {k: num(v, 2) for k, v in plan.parts_plan.items()}, "habits": {k: num(v, 2) for k, v in plan.parts_habits.items()}},
        "battery": battery,
        "rooms": rooms,
        "guard": guard,
        "slab_note": plan.slab_note,
        "warnings": plan.warnings,
        "notes": plan.notes,
        "violations": plan.violations,
    }


def whatif_json(r) -> dict:
    return {
        "change": r.change, "title": r.title, "cost_rs": r.cost_rs, "notes": r.notes,
        "annual_before": num(r.annual_before, 2), "annual_after": num(r.annual_after, 2), "annual_saving": num(r.annual_saving, 2),
        "payback_years": num(r.payback_years, 2),
        "months": [{"year": m.year, "month": m.month, "before_rs": num(m.before_rs, 2), "after_rs": num(m.after_rs, 2),
                    "before_units": num(m.before_units, 1), "after_units": num(m.after_units, 1), "saving_rs": num(m.saving_rs, 2)} for m in r.months],
    }


def chemistry_defaults() -> dict:
    return {key: {"label": c["label"], "round_trip": c["round_trip"], "usable": c["usable"], "cycles": c["cycles"]} for key, c in CHEMISTRY.items()}
