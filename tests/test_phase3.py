"""Phase 3: the slab guard, what-if, and the string algorithms."""

import random

import pytest

from bijli.planner import plan_day
from bijli.samples import sample_homes
from bijli.slab_guard import GREEDY_COUNTEREXAMPLE, cover_brute_force, cover_dp, cover_greedy
from bijli.text import edit_distance, find_tariff_rows, kmp_search, naive_search, prefix_function, search_appliances
from bijli.whatif import apply_change, next_months, what_if

HOMES = sample_homes()


# --- Slab guard: covering knapsack -------------------------------------------------------------


def test_cover_dp_matches_brute_force():
    rng = random.Random(7)
    for _ in range(300):
        k = rng.randint(0, 9)
        units = [rng.randint(1, 12) for _ in range(k)]
        comfort = [rng.choice([1.0, 2.0, 3.0, 5.0, 0.5]) for _ in range(k)]
        need = rng.randint(0, 40)
        dp, brute = cover_dp(units, comfort, need), cover_brute_force(units, comfort, need)
        if brute is None:
            assert dp is None
            continue
        assert dp.comfort == pytest.approx(brute.comfort)
        assert sum(units[i] for i in dp.chosen) >= need
        assert sum(comfort[i] for i in dp.chosen) == pytest.approx(dp.comfort)


def test_ratio_greedy_is_not_optimal():
    ex = GREEDY_COUNTEREXAMPLE
    greedy = cover_greedy(ex["units"], ex["comfort"], ex["need"])
    best = cover_dp(ex["units"], ex["comfort"], ex["need"])
    assert greedy.comfort == ex["greedy"] and best.comfort == ex["optimal"]
    assert best.chosen == [1, 2]


def test_dp_table_size_is_k_times_gap():
    best = cover_dp([3, 4, 5], [1.0, 1.0, 1.0], 9)
    assert best.cells == 4 * 10


def test_guard_steps_back_under_a_limit_when_it_pays():
    plan = plan_day(HOMES["Unprotected 300-unit home (Islamabad)"], 2026, 12, detail=False)
    guard = plan.guard
    assert guard is not None and guard.limit == 200 and guard.need == guard.units - 200
    assert guard.worth_it and guard.saving_rs > guard.comfort_rs
    assert sum(a.units for a in guard.chosen) >= guard.need
    assert guard.bill_after < guard.bill_now


def test_guard_reports_the_cliff_when_nothing_covers_it():
    plan = plan_day(HOMES["UPS home with lead-acid batteries (Multan)"], 2026, 12, detail=False)
    guard = plan.guard
    assert guard is not None and not guard.chosen and not guard.worth_it
    assert "Expect the higher slab" in guard.message


def test_tou_homes_have_no_slab_guard():
    assert plan_day(HOMES["TOU home with 5 kW of solar (Lahore)"], 2026, 12, detail=False).guard is None


# --- What-if -------------------------------------------------------------------------------------


def test_more_panels_cut_the_bill():
    result = what_if(HOMES["TOU home with 5 kW of solar (Lahore)"], {"kind": "panels", "add_kwp": 3, "cost_rs": 300000}, 2026, 12, months=3)
    assert len(result.months) == 3 and [(m.year, m.month) for m in result.months] == [(2026, 12), (2027, 1), (2027, 2)]
    assert all(m.after_rs < m.before_rs for m in result.months)
    assert result.payback_years and result.payback_years > 0


def test_inverter_ac_uses_less_energy():
    home = HOMES["UPS home with lead-acid batteries (Multan)"]
    changed, _, title, _ = apply_change(home, {"kind": "inverter_ac"})
    assert "Inverter AC" in title
    assert any(a.type_id == "ac_inverter_1ton" for a in changed.appliances)
    result = what_if(home, {"kind": "inverter_ac"}, 2026, 6, months=2)
    assert all(m.after_units < m.before_units for m in result.months)


def test_battery_what_if_marks_essentials_on_backup():
    home = HOMES["TOU home with 5 kW of solar (Lahore)"]
    changed, _, _, notes = apply_change(home, {"kind": "battery", "capacity_kwh": 5})
    assert changed.storage is not None and any(a.on_backup for a in changed.appliances)
    assert any("assumed on backup" in n for n in notes)


def test_same_tariff_changes_nothing():
    result = what_if(HOMES["Small protected home (Lahore)"], {"kind": "tariff", "tariff_id": "CY2026-SRO279"}, 2026, 11, months=2)
    assert result.annual_saving == pytest.approx(0)


def test_unknown_changes_are_rejected():
    with pytest.raises(ValueError):
        apply_change(HOMES["Small protected home (Lahore)"], {"kind": "wind turbine"})
    with pytest.raises(ValueError):
        apply_change(HOMES["Small protected home (Lahore)"], {"kind": "inverter_ac"})  # no fixed-speed AC


def test_next_months_wraps_the_year():
    assert next_months(2026, 11, 4) == [(2026, 11), (2026, 12), (2027, 1), (2027, 2)]


# --- Strings ---------------------------------------------------------------------------------------


def test_prefix_function():
    assert prefix_function("aabaaab") == [0, 1, 0, 1, 2, 2, 3]


@pytest.mark.parametrize("seed", range(20))
def test_kmp_matches_naive_and_python(seed):
    rng = random.Random(seed)
    text = "".join(rng.choice("ab") for _ in range(rng.randint(0, 200)))
    pattern = "".join(rng.choice("ab") for _ in range(rng.randint(1, 6)))
    expected = [i for i in range(len(text) - len(pattern) + 1) if text.startswith(pattern, i)]
    assert kmp_search(text, pattern).positions == expected
    assert naive_search(text, pattern).positions == expected


def test_kmp_is_linear_where_naive_is_quadratic():
    text, pattern = "a" * 2000 + "b", "a" * 100 + "b"
    kmp, naive = kmp_search(text, pattern), naive_search(text, pattern)
    assert kmp.positions == naive.positions == [1900]
    assert kmp.comparisons <= 2 * len(text)
    assert naive.comparisons > 25 * kmp.comparisons  # about m / 2 times more here


@pytest.mark.parametrize(
    "a,b,d",
    [("", "", 0), ("", "abc", 3), ("kitten", "sitting", 3), ("flaw", "lawn", 2), ("refigerator", "refrigerator", 1), ("geyser", "geezer", 2)],
)
def test_edit_distance(a, b, d):
    assert edit_distance(a, b) == d == edit_distance(b, a)


@pytest.mark.parametrize(
    "query,type_id",
    [("refigerator", "fridge"), ("geezer", "geyser_electric"), ("pankha", "fan_conventional"), ("istri", "iron"),
     ("washng machine", "washing_machine"), ("router", "wifi_router"), ("motr", "water_motor")],
)
def test_appliance_search_tolerates_typos_and_roman_urdu(query, type_id):
    assert search_appliances(query)[0].type_id == type_id


def test_appliance_search_finds_nothing_for_nonsense():
    assert search_appliances("qqqqzzzz") == []


def test_sro_row_finder():
    text = "Residential\n  Up to 50 Units - Life Line   -  3.95\n  001-100   Units   275  22.44\n  101-200 Units  300 28.91\n"
    rows = find_tariff_rows(text)
    assert [(r.line_no, r.label, r.numbers) for r in rows] == [
        (2, "Up to 50 Units", [3.95]),
        (3, "001-100 Units", [275.0, 22.44]),
        (4, "101-200 Units", [300.0, 28.91]),
    ]
