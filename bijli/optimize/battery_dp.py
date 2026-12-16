"""Battery dynamic programming over (slot, charge level).

Once the loads are placed, the battery is a sequence of decisions: at the
start of each slot it holds some charge, and it moves to another level by
the end of the slot. Charge levels are rounded to L + 1 evenly spaced
values. The cost of a move depends only on the slot and the two levels, so

    V_(t+1)(l') = min over l of [ V_t(l) + cost_t(l, l') ]

gives the cheapest way to every level after every slot, in O(T L^2) time
for a fixed starting level. The day must end with at least the starting
charge; when the start is free, every start is tried at once, O(T L^3).

The same recursion is a shortest path in a layered graph whose nodes are
(slot, level) pairs (see graph.py): the DP is the DAG relaxation of that
graph in layer order. Edge costs are negative where solar is exported, so
Dijkstra's algorithm is not safe there, while the DAG order is.

The DP is exact for the battery once the loads are fixed, up to the
rounding of levels. With 100% efficiencies and whole-number data the LP
has a whole-number optimum too, and the DP matches it exactly; otherwise
the gap shrinks as L grows (tests check both).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from .problem import BatteryPlan, DayProblem, ThermalPlan
from .simulate import backed_load_kw, flexible_kw, thermal_kw

TOL = 1e-9


@dataclass
class DPResult:
    plan: BatteryPlan
    cost_rs: float  # the DP's own total over the day (money, wear and penalties it sees)
    levels: np.ndarray
    states: int
    transitions: int


def level_grid(problem: DayProblem, levels: int) -> np.ndarray:
    spec = problem.battery
    grid = np.linspace(spec.min_kwh, spec.max_kwh, levels + 1)
    extra = [spec.start_kwh] if spec.start_kwh is not None else []
    if spec.reserve_kwh > 0:
        extra.append(spec.floor_kwh)
    for value in extra:
        if np.abs(grid - value).min() > 1e-9:
            grid = np.sort(np.r_[grid, value])
    return grid


def base_series(
    problem: DayProblem,
    energy_by_key: dict[str, np.ndarray] | None,
    thermal: dict[str, ThermalPlan] | None,
) -> tuple[np.ndarray, np.ndarray]:
    energy_by_key = energy_by_key or {}
    base = problem.served_fixed_kw + flexible_kw(problem, energy_by_key) + thermal_kw(problem, thermal)
    return base, backed_load_kw(problem, energy_by_key, thermal)


def slot_costs(problem: DayProblem, base_kw: np.ndarray, backed_kw: np.ndarray, t: int, lv: np.ndarray) -> np.ndarray:
    """cost[l, l2]: cost of slot t if the battery goes from level lv[l] to lv[l2]; inf if not allowed."""
    spec, dt = problem.battery, problem.slot_hours
    on = bool(problem.on[t])
    solar = float(problem.available_solar[t])
    step = lv[None, :] - lv[:, None]
    charge = np.maximum(step, 0.0) / (spec.charge_eff * dt)
    discharge = np.maximum(-step, 0.0) * spec.discharge_eff / dt
    ok = (charge <= spec.max_charge_kw + TOL) & (discharge <= spec.max_discharge_kw + TOL)
    ok &= discharge <= backed_kw[t] + TOL
    if spec.mode == "ups" and on:
        ok &= discharge <= TOL
    if not on or not spec.grid_charging:
        ok &= charge <= max(solar - base_kw[t], 0.0) + TOL
    net = base_kw[t] + charge - discharge - solar
    if on:
        imports = np.maximum(net, 0.0)
        if problem.import_limit_kw is not None:
            ok &= imports <= problem.import_limit_kw + TOL
        if problem.export_allowed:
            exports = np.maximum(-net, 0.0)
            if problem.export_limit_kw is not None:
                exports = np.minimum(exports, problem.export_limit_kw)
        else:
            exports = 0.0
        cost = dt * (problem.import_price[t] * imports - problem.export_credit * exports)
        if spec.reserve_kwh > 0:
            cost = cost + problem.reserve_penalty * dt * np.maximum(spec.floor_kwh - lv[None, :], 0.0)
    else:
        cost = dt * problem.unserved_penalty * np.maximum(net, 0.0)
    cost = cost + dt * spec.wear_rs_per_kwh * discharge
    return np.where(ok, cost, math.inf)


def solve_battery_dp(
    problem: DayProblem,
    energy_by_key: dict[str, np.ndarray] | None = None,
    thermal: dict[str, ThermalPlan] | None = None,
    levels: int = 40,
) -> DPResult:
    spec = problem.battery
    if spec is None:
        raise ValueError("The battery DP needs a battery.")
    base, backed = base_series(problem, energy_by_key, thermal)
    lv = level_grid(problem, levels)
    n = len(lv)
    if spec.start_kwh is not None:
        starts = np.array([int(np.abs(lv - spec.start_kwh).argmin())])
    else:
        starts = np.arange(n)
    value = np.full((len(starts), n), math.inf)
    value[np.arange(len(starts)), starts] = 0.0
    choices = []
    for t in range(problem.T):
        cost = slot_costs(problem, base, backed, t, lv)
        total = value[:, :, None] + cost[None, :, :]  # (start, from, to)
        best_from = total.argmin(axis=1)
        value = np.take_along_axis(total, best_from[:, None, :], axis=1)[:, 0, :]
        choices.append(best_from)
    # The day ends with at least the starting charge.
    ends_ok = lv[None, :] >= lv[starts][:, None] - 1e-9
    final = np.where(ends_ok, value, math.inf)
    i, j = np.unravel_index(int(final.argmin()), final.shape)
    if not math.isfinite(final[i, j]):
        raise ValueError("No battery schedule meets the limits.")
    path = [int(j)]
    for t in range(problem.T - 1, -1, -1):
        path.append(int(choices[t][i, path[-1]]))
    path.reverse()
    level = lv[path]
    step = np.diff(level)
    dt = problem.slot_hours
    plan = BatteryPlan(
        charge_kw=np.maximum(step, 0.0) / (spec.charge_eff * dt),
        discharge_kw=np.maximum(-step, 0.0) * spec.discharge_eff / dt,
        level_kwh=level,
    )
    return DPResult(plan, float(final[i, j]), lv, states=len(starts) * n * (problem.T + 1), transitions=len(starts) * n * n * problem.T)
