"""Phase 2 gate: our own methods agree with HiGHS on every test case."""

import math
import random

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from scipy.optimize import linprog

from bijli.optimize import BatterySpec, DayProblem, FlexibleLoad, check_schedule, solve
from bijli.optimize.graph import dijkstra_counterexample
from bijli.optimize.segment_tree import NaiveRanges, SegmentTree
from bijli.optimize.simplex import simplex

PRICES = [22.44, 34.53, 41.85, 46.85]


def random_problem(rng, T=8, max_loads=3, battery=False, outages=False, limit=False, kinds=("pausable", "one_go")):
    fixed = [rng.choice([0.1, 0.4, 0.8]) for _ in range(T)]
    credit = rng.choice([0.0, 8.13])
    loads = []
    for i in range(rng.randint(1, max_loads)):
        hours = float(rng.randint(1, 3))
        start = rng.randint(0, T - math.ceil(hours))
        end = rng.randint(start + math.ceil(hours), T)
        loads.append(FlexibleLoad(f"l{i}", f"L{i}", rng.choice(kinds), rng.choice([0.5, 0.75, 1.8, 2.0]), hours, (start, end), rng.randint(0, T - 1)))
    spec = None
    if battery:
        spec = BatterySpec(
            capacity_kwh=rng.choice([1.0, 2.4, 5.0]),
            usable_fraction=rng.choice([0.5, 0.8, 1.0]),
            charge_eff=rng.choice([1.0, 0.9]),
            discharge_eff=rng.choice([1.0, 0.92]),
            max_charge_kw=rng.choice([0.5, 1.0, 2.0]),
            max_discharge_kw=rng.choice([0.5, 1.0, 2.0]),
            wear_rs_per_kwh=rng.choice([0.0, 5.0]),
            mode=rng.choice(["ups", "hybrid"]),
            grid_charging=rng.choice([True, False]),
            reserve_kwh=rng.choice([0.0, 0.3]),
        )
    grid_on = None
    if outages:
        grid_on = np.ones(T)
        s = rng.randint(0, T - 2)
        grid_on[s : s + rng.randint(1, 2)] = 0
    return DayProblem(
        1.0,
        [rng.choice([0.0, 0.3, 1.0, 2.5]) for _ in range(T)],
        fixed,
        [rng.choice(PRICES) for _ in range(T)],
        credit,
        credit > 0,
        loads,
        import_limit_kw=rng.choice([2.0, 3.0, 4.0]) if limit else None,
        shift_penalty=rng.choice([0.0, 0.25]),
        battery=spec,
        grid_on=grid_on,
        backed_kw=np.array(fixed) * 0.5 if battery else None,
    )


def only_unplaced(problems):
    return all("not placed" in p for p in problems)


@pytest.mark.parametrize("rule", ["dantzig", "bland"])
def test_own_simplex_matches_highs_with_duals(rule):
    rng = np.random.default_rng(7)
    for _ in range(40):
        n, m, k = rng.integers(4, 9), rng.integers(3, 7), rng.integers(0, 3)
        x0 = rng.uniform(0, 10, n)
        A = rng.normal(size=(m, n))
        b = A @ x0 + rng.uniform(0.1, 2.0, m)
        E = rng.normal(size=(k, n))
        c = rng.normal(size=n)
        ref = linprog(c, A_ub=A, b_ub=b, A_eq=E if k else None, b_eq=E @ x0 if k else None, bounds=(0, 10), method="highs")
        ours = simplex(c, A, b, E if k else None, E @ x0 if k else None, np.zeros(n), np.full(n, 10.0), rule=rule)
        assert ours.ok
        assert ours.objective == pytest.approx(ref.fun, abs=1e-7)
        assert np.allclose(ours.duals_ub, ref.ineqlin.marginals, atol=1e-6)
        if k:
            assert np.allclose(ours.duals_eq, ref.eqlin.marginals, atol=1e-6)


def test_simplex_reports_infeasible_and_unbounded():
    assert simplex([1.0], A_ub=[[1.0]], b_ub=[-1.0]).status == "infeasible"  # x <= -1 with x >= 0
    assert simplex([-1.0], A_ub=[[-1.0]], b_ub=[0.0]).status == "unbounded"


def test_milp_never_loses_to_brute_force_and_ties_it_on_one_go_loads():
    rng = random.Random(3)
    for _ in range(120):
        one_go = rng.random() < 0.5
        p = random_problem(rng, limit=rng.random() < 0.5, kinds=("one_go",) if one_go else ("pausable", "one_go"))
        brute, milp = solve(p, "brute_force"), solve(p, "milp")
        if not brute.feasible:
            continue
        assert milp.objective_rs <= brute.objective_rs + 1e-6
        if one_go:
            assert milp.objective_rs == pytest.approx(brute.objective_rs, abs=1e-6)


def test_own_methods_agree_with_highs():
    """The gate: our simplex = HiGHS LP, our branch and bound = HiGHS MILP, on batteries, outages and limits."""
    rng = random.Random(11)
    checked = 0
    for _ in range(40):
        p = random_problem(rng, battery=rng.random() < 0.6, outages=rng.random() < 0.3, limit=rng.random() < 0.3)
        lp, ours = solve(p, "lp"), solve(p, "simplex")
        assert lp.status == ours.status
        if lp.status == "failed":
            continue
        assert ours.bound_rs == pytest.approx(lp.bound_rs, abs=1e-5)
        milp, bnb = solve(p, "milp"), solve(p, "bnb", lp="simplex")
        assert milp.status == bnb.status == "optimal"
        assert bnb.objective_rs == pytest.approx(milp.objective_rs, abs=1e-5)
        assert milp.objective_rs >= lp.bound_rs - 1e-6
        assert only_unplaced(check_schedule(p, milp)) and only_unplaced(check_schedule(p, bnb))
        checked += 1
    assert checked >= 30


def battery_only(rng, eff=1.0):
    T = 6
    spec = BatterySpec(2.0, 1.0, eff, eff, 1.0, 1.0, wear_rs_per_kwh=rng.choice([0.0, 3.0]),
                       mode=rng.choice(["hybrid", "ups"]), grid_charging=rng.choice([True, False]))
    fixed = [rng.choice([0.5, 1.0, 2.0]) for _ in range(T)]
    grid_on = np.ones(T)
    if rng.random() < 0.4:
        grid_on[rng.randint(0, T - 1)] = 0
    credit = rng.choice([0.0, 8.13])
    return DayProblem(1.0, [rng.choice([0.0, 1.0, 2.0, 3.0]) for _ in range(T)], fixed, [rng.choice(PRICES) for _ in range(T)],
                      credit, credit > 0, [], battery=spec, grid_on=grid_on, backed_kw=fixed, shift_penalty=0)


def test_battery_dp_matches_the_milp_exactly_with_whole_numbers():
    # With 100% efficiency and whole-kWh data the LP has a whole-number optimum on the DP's grid.
    rng = random.Random(5)
    for _ in range(80):
        p = battery_only(rng)
        dp, milp = solve(p, "dp", levels=20), solve(p, "milp")
        assert check_schedule(p, dp) == []
        assert dp.objective_rs == pytest.approx(milp.objective_rs, abs=1e-6)


def test_battery_dp_gap_shrinks_with_finer_levels():
    # With 90% efficiency, a full-power hour moves the charge by 0.9 or 1.11 kWh, which rarely lands
    # on the rounded levels, so the DP gives up at most one level step of energy per hour.
    rng = random.Random(9)
    for _ in range(20):
        p = battery_only(rng, eff=0.9)
        exact = solve(p, "milp").objective_rs
        gaps = [solve(p, "dp", levels=levels).objective_rs - exact for levels in (8, 32, 128)]
        assert gaps[0] + 1e-6 >= gaps[1] >= gaps[2] - 1e-6 >= -2e-6  # nested grids: never worse
        if not p.has_outages:  # during load-shedding the Rs 500/kWh penalty prices that step instead
            step = p.battery.usable_kwh / 128
            assert gaps[2] <= p.T * step * p.import_price.max() / p.battery.round_trip


def test_battery_plans_respect_every_limit():
    rng = random.Random(21)
    for _ in range(40):
        p = random_problem(rng, battery=True, outages=rng.random() < 0.5)
        for method in ("greedy", "dp", "milp"):
            assert only_unplaced(check_schedule(p, solve(p, method))), method


def test_ups_discharges_only_during_load_shedding():
    spec = BatterySpec(2.4, 0.5, 0.9, 0.85, 1.0, 1.0, mode="ups")
    grid_on = np.ones(24)
    grid_on[14:16] = 0
    p = DayProblem(1.0, np.zeros(24), np.full(24, 0.6), np.full(24, 34.53), 0.0, False, [], battery=spec,
                   grid_on=grid_on, backed_kw=np.full(24, 0.3), shift_penalty=0)
    for method in ("greedy", "dp", "milp"):
        s = solve(p, method)
        assert check_schedule(p, s) == []
        assert s.battery.discharge_kw[grid_on > 0].max() <= 1e-9
        assert s.battery.discharge_kw[14:16].sum() > 0.5  # it carries the backed-up 0.3 kW through the outage


@settings(max_examples=150, deadline=None)
@given(
    st.lists(st.floats(-50, 50, allow_nan=False), min_size=1, max_size=40),
    st.lists(st.tuples(st.integers(0, 39), st.integers(0, 39), st.floats(-5, 5, allow_nan=False), st.integers(0, 2)), max_size=30),
)
def test_segment_tree_matches_a_plain_list(values, operations):
    tree, plain = SegmentTree(values), NaiveRanges(values)
    n = len(values)
    for a, b, delta, kind in operations:
        lo, hi = sorted((a % n, b % n))
        if kind == 0:
            tree.add(lo, hi, delta)
            plain.add(lo, hi, delta)
        elif kind == 1:
            assert tree.min(lo, hi) == pytest.approx(plain.min(lo, hi), abs=1e-9)
        else:
            assert tree.max(lo, hi) == pytest.approx(plain.max(lo, hi), abs=1e-9)


def test_dijkstra_fails_on_export_edges_but_dag_relaxation_and_bellman_ford_do_not():
    result = dijkstra_counterexample()
    assert result["dag"]["cost"] == pytest.approx(-32.52)
    assert result["bellman_ford"]["cost"] == pytest.approx(-32.52)
    assert result["dijkstra"]["cost"] == pytest.approx(-6.12)
    # Every path has the same number of edges, so shifting all weights up makes Dijkstra safe.
    assert result["dijkstra_shifted"]["cost"] == pytest.approx(-32.52)
