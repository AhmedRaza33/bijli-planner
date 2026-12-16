"""Day-ahead optimizer: one solve() interface for every method.

  greedy       loads by the greedy, battery by the inverter's default rule
  dp           loads by the greedy, battery by dynamic programming
  brute_force  every combination of load placements (tiny cases, no battery)
  lp           HiGHS on the LP relaxation (one-go loads may come out split)
  simplex      our own simplex on the same LP
  milp         HiGHS on the full MILP: the true optimum (default in the app)
  bnb          our own branch and bound on our own simplex (small cases)
"""

from __future__ import annotations

import time

import numpy as np

from .battery_dp import solve_battery_dp
from .battery_rule import rule_battery
from .branch_bound import branch_and_bound
from .brute_force import solve_brute_force
from .greedy import solve_greedy
from .highs import highs_lp, highs_milp
from .lp_model import build_day_model, decode
from .problem import BatteryPlan, BatterySpec, DayProblem, FlexibleLoad, Placement, Schedule, ThermalLoad, ThermalPlan
from .simplex import simplex
from .simulate import DayFlows, check_schedule, flows, objective_parts, objective_rs

METHOD_INFO = {
    "greedy": {"label": "Greedy + inverter rule", "exact": False, "own": True},
    "dp": {"label": "Greedy + battery DP", "exact": False, "own": True},
    "brute_force": {"label": "Brute force", "exact": True, "own": True},
    "lp": {"label": "LP relaxation (HiGHS)", "exact": False, "own": False},
    "simplex": {"label": "LP relaxation (our simplex)", "exact": False, "own": True},
    "milp": {"label": "MILP (HiGHS)", "exact": True, "own": False},
    "bnb": {"label": "Branch and bound (ours, HiGHS for each node's LP)", "exact": True, "own": True},
}


def _greedy(problem: DayProblem, **options) -> Schedule:
    schedule = solve_greedy(problem, options.get("order", "largest_first"))
    if problem.battery is not None:
        energy = {k: p.energy_kwh for k, p in schedule.placements.items() if p.feasible}
        schedule.battery = rule_battery(problem, energy)
    schedule.status = "heuristic"
    return schedule


def _greedy_dp(problem: DayProblem, **options) -> Schedule:
    schedule = solve_greedy(problem)
    schedule.method = "dp"
    schedule.status = "heuristic"
    if problem.battery is not None:
        energy = {k: p.energy_kwh for k, p in schedule.placements.items() if p.feasible}
        result = solve_battery_dp(problem, energy, levels=options.get("levels", 40))
        schedule.battery = result.plan
        schedule.stats.update(levels=len(result.levels), states=result.states, transitions=result.transitions)
    return schedule


def _brute(problem: DayProblem, **options) -> Schedule:
    if problem.battery is not None or problem.thermal:
        raise ValueError("Brute force covers flexible loads only; use the DP or MILP for batteries and ACs.")
    schedule = solve_brute_force(problem)
    schedule.status = "optimal" if schedule.feasible else "failed"
    return schedule


def _from_solution(problem, method, model, unplaceable, x, duals_eq, status) -> Schedule:
    decoded = decode(problem, model, x, duals_eq, unplaceable)
    if decoded.fractional:
        status = "relaxation"
    return Schedule(
        method=method,
        placements=decoded.placements,
        battery=decoded.battery,
        thermal=decoded.thermal,
        status=status,
        marginal_value=decoded.marginal_value,
        stats={"variables": model.n, "rows": model.A_eq.shape[0] + model.A_ub.shape[0], "integers": int(model.integer.sum())},
    )


def _failed(problem: DayProblem, method: str, note: str) -> Schedule:
    """No feasible plan: fall back to the greedy, which reports what it couldn't place."""
    schedule = _greedy(problem)
    schedule.method = method
    schedule.status = "failed"
    schedule.stats["note"] = note
    return schedule


def _solve_lp(model, solver: str, rule: str = "dantzig"):
    """(ok, x, duals_eq, objective, iterations, status) from HiGHS or our simplex."""
    if solver == "highs":
        r = highs_lp(model)
        return r.ok, r.x, r.duals_eq, r.objective, r.stats.get("iterations", 0), r.status
    r = simplex(model.c, model.A_ub, model.b_ub, model.A_eq, model.b_eq, model.lb, model.ub, rule=rule)
    return r.ok, r.x, r.duals_eq, r.objective + model.constant, r.iterations, r.status


def _lp(problem: DayProblem, solver: str = "highs", **options) -> Schedule:
    method = "lp" if solver == "highs" else "simplex"
    full, unplaceable = build_day_model(problem)
    model = full.relaxed()
    ok, x, duals, value, iterations, status = _solve_lp(model, solver, options.get("rule", "dantzig"))
    if not ok:
        return _failed(problem, method, f"LP {status}")
    whole = not full.has_integers or np.abs(x[full.integer] - np.round(x[full.integer])).max() <= 1e-6
    schedule = _from_solution(problem, method, model, unplaceable, x, duals, "optimal" if whole else "relaxation")
    schedule.bound_rs = value
    schedule.stats["iterations"] = iterations
    if schedule.status == "relaxation":
        schedule.objective_rs = value
    return schedule


def _milp(problem: DayProblem, solver: str = "highs", **options) -> Schedule:
    method = "milp" if solver == "highs" else "bnb"
    model, unplaceable = build_day_model(problem)
    if not model.has_integers:
        ok, x, duals, value, iterations, status = _solve_lp(model, "highs" if solver == "highs" else "simplex")
        if not ok:
            return _failed(problem, method, f"LP {status}")
        schedule = _from_solution(problem, method, model, unplaceable, x, duals, "optimal")
        schedule.bound_rs = value
        schedule.stats.update(nodes=1, iterations=iterations)
        return schedule
    if solver == "highs":
        r = highs_milp(model, time_limit=options.get("time_limit", 30.0))
        if r.x is None:
            return _failed(problem, method, f"MILP {r.status}")
        x, bound, nodes, status = r.x, r.bound, r.stats.get("nodes", 0), "optimal" if r.ok else "heuristic"
    else:
        b = branch_and_bound(
            model,
            lp=options.get("lp", "highs"),
            max_nodes=options.get("max_nodes", 20_000),
            time_limit=options.get("time_limit", 20.0),
            sos1=options.get("sos1", True),
        )
        if b.x is None:
            return _failed(problem, method, f"branch and bound {b.status}")
        x, bound, nodes, status = b.x, b.bound, b.nodes, "optimal" if b.status == "optimal" else "heuristic"
    # Duals of the LP left once the whole-number choices are fixed: the prices the plan faces.
    fixed = highs_lp(model.with_integers_fixed(x))
    schedule = _from_solution(problem, method, model, unplaceable, fixed.x if fixed.ok else x, fixed.duals_eq if fixed.ok else None, status)
    schedule.bound_rs = bound
    schedule.stats["nodes"] = nodes
    return schedule


METHODS = {
    "greedy": _greedy,
    "dp": _greedy_dp,
    "brute_force": _brute,
    "lp": lambda p, **o: _lp(p, "highs", **o),
    "simplex": lambda p, **o: _lp(p, "simplex", **o),
    "milp": lambda p, **o: _milp(p, "highs", **o),
    "bnb": lambda p, **o: _milp(p, "bnb", **o),
}


def solve(problem: DayProblem, method: str = "greedy", **options) -> Schedule:
    """Solve one day with the chosen method, and price the result."""
    if method not in METHODS:
        raise ValueError(f"Unknown method: {method}. Choose from {', '.join(METHODS)}.")
    started = time.perf_counter()
    schedule = METHODS[method](problem, **options)
    schedule.solve_ms = (time.perf_counter() - started) * 1000
    energy = {k: p.energy_kwh for k, p in schedule.placements.items() if p.feasible}
    money, objective = objective_rs(problem, energy, schedule.battery, schedule.thermal)
    schedule.money_rs = money
    if schedule.status != "relaxation":
        schedule.objective_rs = objective
    return schedule


__all__ = [
    "METHODS",
    "METHOD_INFO",
    "BatteryPlan",
    "BatterySpec",
    "DayFlows",
    "DayProblem",
    "FlexibleLoad",
    "Placement",
    "Schedule",
    "ThermalLoad",
    "ThermalPlan",
    "check_schedule",
    "flows",
    "objective_parts",
    "objective_rs",
    "solve",
]
