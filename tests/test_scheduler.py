"""Greedy and sliding-window scheduler against brute force and an LP.

Course claims checked here:
- greedy is optimal for one pausable load (it matches an LP solved by HiGHS);
- the sliding window is optimal for one one-go load (it matches brute force);
- greedy fails in general (the design doc's counterexamples);
- no schedule ever breaks an appliance requirement.
"""

import math

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from scipy.optimize import linprog

from bijli.optimize import DayProblem, FlexibleLoad, check_schedule, flows, solve
from bijli.optimize.greedy import solve_greedy
from bijli.optimize.simulate import objective_rs
from bijli.optimize.sorting import merge_sort

T = 8
PRICES = [22.44, 34.53, 41.85, 46.85]


@st.composite
def problems(draw, kinds=("pausable", "one_go"), max_loads=3, solar=True, limit=False, whole_hours=True):
    prices = draw(st.lists(st.sampled_from(PRICES), min_size=T, max_size=T))
    solar_kw = draw(st.lists(st.sampled_from([0.0, 0.3, 1.0, 2.5]), min_size=T, max_size=T)) if solar else [0.0] * T
    fixed = draw(st.lists(st.sampled_from([0.1, 0.4, 0.8]), min_size=T, max_size=T))
    credit = draw(st.sampled_from([0.0, 8.13]))
    loads = []
    for i in range(draw(st.integers(1, max_loads))):
        kind = draw(st.sampled_from(kinds))
        hours = float(draw(st.integers(1, 3))) if whole_hours else draw(st.sampled_from([0.5, 1.0, 1.5, 2.0]))
        need = math.ceil(hours)
        start = draw(st.integers(0, T - need))
        end = draw(st.integers(start + need, T))
        loads.append(
            FlexibleLoad(
                key=f"load{i}",
                name=f"Load {i}",
                kind=kind,
                power_kw=draw(st.sampled_from([0.5, 0.75, 1.8, 2.0])),
                hours=hours,
                window=(start, end),
                preferred_start=draw(st.integers(0, T - 1)),
            )
        )
    return DayProblem(
        slot_hours=1.0,
        solar_kw=solar_kw,
        fixed_load_kw=fixed,
        import_price=prices,
        export_credit=credit,
        export_allowed=credit > 0,
        flexible=loads,
        import_limit_kw=draw(st.sampled_from([2.0, 3.0, 4.0])) if limit else None,
        shift_penalty=draw(st.sampled_from([0.0, 0.25])),
    )


def added_cost(problem, schedule):
    """Cost of the flexible loads alone: the schedule's objective minus the fixed load's cost."""
    return schedule.objective_rs - flows(problem, {}).cost_rs


def lp_single_pausable(problem):
    """The same problem as an LP: a_t from solar surplus, b_t from the grid, sum = energy needed."""
    load, dt = problem.flexible[0], problem.slot_hours
    surplus = np.maximum(problem.solar_kw - problem.fixed_load_kw, 0) * dt
    cap = load.power_kw * dt
    slots = range(*load.window)
    cost, bounds = [], []
    for t in slots:
        penalty = problem.shift_penalty * load.shift_hours(t, dt)
        cost += [problem.surplus_value + penalty, problem.import_price[t] + penalty]
        bounds += [(0, min(surplus[t], cap)), (0, cap)]
    n = len(slots)
    per_slot = np.zeros((n, 2 * n))
    for i in range(n):
        per_slot[i, 2 * i : 2 * i + 2] = 1
    result = linprog(
        cost,
        A_ub=per_slot,
        b_ub=[cap] * n,
        A_eq=np.ones((1, 2 * n)),
        b_eq=[load.energy_kwh],
        bounds=bounds,
        method="highs",
    )
    assert result.status == 0
    return result.fun


@settings(max_examples=200, deadline=None)
@given(problems(kinds=("pausable",), max_loads=1, whole_hours=False))
def test_greedy_is_optimal_for_one_pausable_load(problem):
    schedule = solve(problem, "greedy")
    assert check_schedule(problem, schedule) == []
    assert added_cost(problem, schedule) == pytest.approx(lp_single_pausable(problem), abs=1e-6)


@settings(max_examples=200, deadline=None)
@given(problems(kinds=("one_go",), max_loads=1, whole_hours=False))
def test_sliding_window_is_optimal_for_one_one_go_load(problem):
    greedy = solve(problem, "greedy")
    brute = solve(problem, "brute_force")
    assert check_schedule(problem, greedy) == []
    assert greedy.objective_rs == pytest.approx(brute.objective_rs, abs=1e-6)


@settings(max_examples=150, deadline=None)
@given(problems(solar=False))
def test_greedy_matches_brute_force_when_loads_do_not_interact(problem):
    # Without solar or an import limit each slot's cost is linear, so the loads are independent.
    greedy = solve(problem, "greedy")
    brute = solve(problem, "brute_force")
    assert check_schedule(problem, greedy) == []
    assert greedy.objective_rs == pytest.approx(brute.objective_rs, abs=1e-6)


@settings(max_examples=150, deadline=None)
@given(problems(kinds=("one_go",), limit=True))
def test_greedy_never_beats_brute_force_on_shared_limits(problem):
    greedy = solve(problem, "greedy")
    brute = solve(problem, "brute_force")
    if greedy.feasible:
        assert brute.feasible
        assert check_schedule(problem, greedy) == []
        assert greedy.objective_rs >= brute.objective_rs - 1e-6


@settings(max_examples=300, deadline=None)
@given(problems(limit=True, whole_hours=False))
def test_no_schedule_breaks_a_requirement(problem):
    schedule = solve(problem, "greedy")
    problems_found = check_schedule(problem, schedule)
    # Loads the greedy could not fit are reported as unplaced; nothing else may go wrong.
    assert all("not placed" in p for p in problems_found)
    for key, placement in schedule.placements.items():
        assert placement.feasible or not placement.energy_kwh.any()


def _one_slot_loads(powers):
    return [FlexibleLoad(f"l{i}", f"L{i}", "one_go", p, 1.0, (0, 2), 0) for i, p in enumerate(powers)]


def test_greedy_counterexample_from_the_design_doc():
    """A needs 1 kW and B 2 kW for one slot; 2 kW cap; slots cost Rs 10 and Rs 50 a kWh."""
    loads = _one_slot_loads([1.0, 2.0])
    problem = DayProblem(1.0, [0, 0], [0, 0], [10.0, 50.0], 0.0, False, loads, import_limit_kw=2.0, shift_penalty=0.0)
    greedy = solve_greedy(problem, order="input")
    money, _ = objective_rs(problem, {k: p.energy_kwh for k, p in greedy.placements.items()})
    assert money == pytest.approx(110)  # A takes the cheap slot, so B must pay Rs 50
    assert solve(problem, "brute_force").money_rs == pytest.approx(70)


def test_largest_first_greedy_also_fails():
    """Cap 3 kW: B (2 kW) takes the cheap slot first, but A1 + A2 (1.5 kW each) fit there exactly."""
    loads = _one_slot_loads([2.0, 1.5, 1.5])
    problem = DayProblem(1.0, [0, 0], [0, 0], [10.0, 50.0], 0.0, False, loads, import_limit_kw=3.0, shift_penalty=0.0)
    assert solve(problem, "greedy").money_rs == pytest.approx(20 + 150)
    assert solve(problem, "brute_force").money_rs == pytest.approx(30 + 100)


def test_flat_prices_keep_the_usual_time():
    load = FlexibleLoad("motor", "Water motor", "pausable", 0.75, 1.0, (6, 22), 19)
    problem = DayProblem(1.0, np.zeros(24), np.full(24, 0.2), np.full(24, 33.10), 0.0, False, [load])
    placement = solve(problem, "greedy").placements["motor"]
    assert placement.slots() == [19]


def test_unplaceable_load_is_reported_not_forced():
    # 2 kWh needed, but only 0.5 kW of headroom in each of the two allowed slots.
    load = FlexibleLoad("geyser", "Geyser", "pausable", 2.0, 1.0, (0, 2), 0)
    problem = DayProblem(1.0, [0, 0], [2.5, 2.5], [10.0, 50.0], 0.0, False, [load], import_limit_kw=3.0)
    schedule = solve(problem, "greedy")
    assert not schedule.placements["geyser"].feasible
    assert check_schedule(problem, schedule) == ["Geyser: not placed (its window can't supply enough energy under the import limit)."]


def test_unknown_methods_are_rejected():
    problem = DayProblem(1.0, [0], [0], [10.0], 0.0, False, [])
    with pytest.raises(ValueError, match="Unknown method"):
        solve(problem, "quantum")


@given(st.lists(st.tuples(st.integers(0, 5), st.integers())))
def test_merge_sort_sorts_and_is_stable(items):
    assert merge_sort(items, key=lambda x: x[0]) == sorted(items, key=lambda x: x[0])
