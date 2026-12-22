"""End to end on the five fixed test homes, for every month of the year."""

from dataclasses import replace

import numpy as np
import pytest

from bijli.models.appliances import from_type
from bijli.models.household import Household, OutageWindow
from bijli.models.load import build_load
from bijli.planner import plan_day, short_name
from bijli.samples import sample_homes
from bijli.storage import Store

HOMES = sample_homes()
NO_SOLAR_FLAT = ["Small protected home (Lahore)", "Unprotected 300-unit home (Islamabad)", "UPS home with lead-acid batteries (Multan)"]


@pytest.mark.parametrize("name", list(HOMES))
@pytest.mark.parametrize("month", range(1, 13))
def test_plans_never_break_a_requirement(name, month):
    year = 2026 if month >= 2 else 2027
    plan = plan_day(HOMES[name], year, month)
    assert plan.violations == []
    assert plan.schedule.status == "optimal"
    # Essential and comfort loads never move.
    assert np.array_equal(plan.plan_flows.fixed_kw, plan.baseline_flows.fixed_kw)
    # The plan never does worse than current habits on the day it was made for: money, battery wear,
    # demand charge, unmet backup load and comfort together (the tiny shift penalty aside).
    worse = {k: v for k, v in plan.parts_plan.items() if k != "shift"}
    habits = {k: v for k, v in plan.parts_habits.items() if k != "shift"}
    assert sum(worse.values()) <= sum(habits.values()) + 1e-6
    for item in plan.items:
        assert item.reason
    for action in plan.actions:
        assert action.reason and "0.0 kWh" not in action.reason


@pytest.mark.parametrize("name", NO_SOLAR_FLAT)
def test_flat_tariff_without_solar_moves_nothing(name):
    plan = plan_day(HOMES[name], 2026, 12)
    # The only moves are the ones load-shedding forces, and they save nothing.
    assert all("load-shedding" in item.reason for item in plan.items if item.moved)
    assert plan.monthly_saving_rs == pytest.approx(0, abs=0.5)


def test_tou_solar_home_moves_loads_into_solar_hours_in_winter():
    plan = plan_day(HOMES["TOU home with 5 kW of solar (Lahore)"], 2026, 12)
    moved = {item.key: item for item in plan.items if item.moved}
    assert {"water_motor", "iron", "washing_machine", "geyser_electric"} <= set(moved)
    assert all(item.solar_share > 0.9 for item in moved.values())
    assert plan.usage_plan.peak_import_kwh < plan.usage_baseline.peak_import_kwh
    assert plan.monthly_saving_rs > 5000
    low, high = plan.plan_bill_range
    assert low <= plan.bill_plan.net_cost <= high


def test_hazy_day_plan_is_still_valid():
    home = HOMES["TOU home with 5 kW of solar (Lahore)"]
    plan = plan_day(home, 2027, 1, scenario="bad")
    assert plan.violations == []
    assert plan.plan_flows.solar_kwh < plan_day(home, 2027, 1).plan_flows.solar_kwh


def test_move_forced_by_the_window_is_explained_as_such():
    # Flat tariff, no solar: the geyser's usual 18:00 start is outside its 09:00-18:00 window,
    # so the plan must move it, but it saves nothing and must not claim to.
    home = Household(name="Flat home", appliances=[from_type("fan_conventional", 2), from_type("geyser_electric")])
    plan = plan_day(home, 2026, 12)
    geyser = next(item for item in plan.items if item.key == "geyser_electric")
    assert geyser.moved and plan.violations == []
    assert "hours you allowed" in geyser.reason
    assert "cheaper" not in geyser.reason and "saving" not in geyser.reason


def test_net_metering_surplus_month_claims_no_savings():
    home = replace(HOMES["Hybrid home with a lithium battery (Karachi)"], storage=None, outages=[])
    plan = plan_day(home, 2026, 12)
    assert not any(item.moved for item in plan.items)
    assert plan.monthly_saving_rs == pytest.approx(0)


def test_surplus_month_keeps_the_battery_for_load_shedding():
    # Exports earn what imports cost, so cycling the battery only loses energy: it runs only in the outage.
    plan = plan_day(HOMES["Hybrid home with a lithium battery (Karachi)"], 2026, 12)
    on = plan.problem.on > 0.5
    assert plan.schedule.battery.discharge_kw[on].sum() == pytest.approx(0, abs=1e-6)
    assert plan.schedule.battery.discharge_kw[~on].sum() > 0
    assert any(a.kind == "hold" for a in plan.actions)
    assert all("load-shedding" in item.reason for item in plan.items if item.moved)
    assert plan.monthly_saving_rs > 0


def test_load_shedding_is_respected_and_the_backup_carries_its_circuit():
    plan = plan_day(HOMES["UPS home with lead-acid batteries (Multan)"], 2026, 7)
    off = plan.problem.on < 0.5
    assert off.any() and plan.outage_day
    for fl in plan.problem.flexible:
        if not fl.on_backup:
            assert plan.planned_energy[fl.key][off].sum() == pytest.approx(0, abs=1e-9)
    battery = plan.schedule.battery
    assert battery.discharge_kw[~off].sum() == pytest.approx(0, abs=1e-6)  # a UPS discharges only in outages
    assert plan.plan_flows.unserved_kwh == pytest.approx(0, abs=1e-6)
    assert np.allclose(battery.discharge_kw[off], plan.problem.backed[off], atol=1e-6)
    assert any(a.kind == "reserve" for a in plan.actions)


def test_outage_share_weights_the_month():
    home = HOMES["UPS home with lead-acid batteries (Multan)"]
    every_day = plan_day(home, 2026, 7)
    some_days = plan_day(replace(home, outages=[replace(w, days_per_week=3.5) for w in home.outages]), 2026, 7)
    none = plan_day(replace(home, outages=[]), 2026, 7)
    assert some_days.outage_share == pytest.approx(0.5)
    # Load-shedding cuts unbacked load, so the bill falls as outages grow more frequent.
    assert every_day.usage_plan.import_kwh < some_days.usage_plan.import_kwh < none.usage_plan.import_kwh


def test_precooling_never_makes_the_room_warmer():
    plan = plan_day(HOMES["TOU home with 5 kW of solar (Lahore)"], 2026, 7)
    assert plan.rooms
    for room in plan.rooms.values():
        limit = room["comfort_max_c"]
        hot = np.isfinite(limit)
        assert (room["plan_c"][1:][hot] <= limit[hot] + 1e-6).all()
        assert room["plan_c"].min() >= 22 - 1e-6
    precool = [a for a in plan.actions if a.kind == "precool"]
    assert precool and "never warmer" in precool[0].reason
    assert plan.parts_plan["comfort"] == pytest.approx(0, abs=1e-6)


def test_fifteen_minute_slots_agree_with_hourly_ones():
    home = HOMES["TOU home with 5 kW of solar (Lahore)"]
    hourly = plan_day(home, 2026, 12)
    fine = plan_day(home, 2026, 12, slot_minutes=15)
    assert fine.problem.T == 96 and fine.violations == []
    assert fine.load.daily_kwh == pytest.approx(hourly.load.daily_kwh, rel=1e-6)
    # Finer slots also time the usual habits differently, so both bills move a little;
    # the saving the plan finds stays the same within a few percent.
    hourly_saving = hourly.bill_baseline.net_cost - hourly.bill_plan.net_cost
    fine_saving = fine.bill_baseline.net_cost - fine.bill_plan.net_cost
    assert fine_saving == pytest.approx(hourly_saving, rel=0.03)
    assert fine.bill_plan.net_cost == pytest.approx(hourly.bill_plan.net_cost, rel=0.05)


@pytest.mark.parametrize("method", ["greedy", "dp", "milp", "bnb"])
def test_every_planner_method_keeps_minimum_runs(method):
    plan = plan_day(HOMES["TOU home with 5 kW of solar (Lahore)"], 2026, 12, method=method, detail=False)
    assert plan.violations == []
    motor = plan.planned_energy["water_motor"]
    used = motor[motor > 1e-7]
    load = plan.problem.load("water_motor")
    assert (used >= load.min_on_share(1.0) * load.power_kw - 1e-6).all()


def test_exact_methods_never_lose_to_the_greedy():
    for home in HOMES.values():
        greedy = plan_day(home, 2026, 7, method="greedy", detail=False)
        milp = plan_day(home, 2026, 7, method="milp", detail=False)
        assert milp.objective_plan <= greedy.objective_plan + 1e-6


def test_always_on_appliances_stay_on_when_usage_is_scaled():
    load = build_load(HOMES["UPS home with lead-acid batteries (Multan)"], 7, k=0.8)
    assert (load.fixed_by_appliance["fridge"] > 0).all()


def test_the_plan_uses_the_list_as_entered():
    plan = plan_day(HOMES["UPS home with lead-acid batteries (Multan)"], 2026, 7, detail=False)
    assert plan.k == 1.0


def test_outage_windows_wrap_past_midnight():
    window = OutageWindow(23, 1)
    assert window.hours() == 2 and window.covers(23.5) and window.covers(0.5) and not window.covers(1.5)
    home = Household(name="Night outage", outages=[window])
    assert home.grid_on().tolist() == [0.0] + [1.0] * 22 + [0.0]


def test_slab_note_near_a_limit():
    plan = plan_day(HOMES["Unprotected 300-unit home (Islamabad)"], 2026, 7)
    assert plan.slab_note is not None
    assert plan.slab_note["limit"] == 500 and plan.slab_note["saving_rs"] > 1000


def test_short_names():
    assert short_name("Water motor, 1 HP") == "water motor"
    assert short_name("Washing machine (semi-automatic)") == "washing machine"
    assert short_name("AC in bedroom") == "AC in bedroom"


def test_store_round_trip(tmp_path):
    store = Store(tmp_path / "test.sqlite3")
    home = HOMES["TOU home with 5 kW of solar (Lahore)"]
    household_id = store.save_household(home)
    assert store.save_household(home) == household_id  # saving again updates, not duplicates
    assert store.load_household(household_id) == home
    plan = plan_day(home, 2026, 12)
    store.save_run(household_id, plan, home)
    runs = store.list_runs(household_id)
    assert len(runs) == 1
    assert runs[0]["tariff_version_id"] == "CY2026-SRO279"
    assert runs[0]["bill_plan"] == pytest.approx(plan.bill_plan.net_cost)
    store.delete_household(household_id)
    assert store.list_households() == []
    store.close()
