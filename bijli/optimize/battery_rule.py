"""What an inverter does by default, as a baseline for the optimizer.

A hybrid inverter in "solar, battery, utility" order charges from spare
solar and discharges to the backed-up circuits whenever solar falls short,
down to the reserve (load-shedding may use the reserve). A UPS keeps the
battery full from the grid and discharges only during load-shedding. These
rules are greedy and myopic: they never ask whether a unit is worth more
now or later, which is what the DP and the LP answer (assumption B4).
"""

from __future__ import annotations

import numpy as np

from .problem import BatteryPlan, DayProblem, ThermalPlan
from .simulate import backed_load_kw, flexible_kw, thermal_kw


def rule_battery(
    problem: DayProblem,
    energy_by_key: dict[str, np.ndarray],
    thermal: dict[str, ThermalPlan] | None = None,
) -> BatteryPlan | None:
    spec = problem.battery
    if spec is None:
        return None
    T, dt = problem.T, problem.slot_hours
    on = problem.on
    solar = problem.available_solar
    load = problem.served_fixed_kw + flexible_kw(problem, energy_by_key) + thermal_kw(problem, thermal)
    backed = backed_load_kw(problem, energy_by_key, thermal)
    eta_c, eta_d = spec.charge_eff, spec.discharge_eff

    def run(start: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        c, d, b = np.zeros(T), np.zeros(T), np.empty(T + 1)
        b[0] = start
        for t in range(T):
            level = b[t]
            room = max(spec.max_kwh - level, 0.0) / (eta_c * dt)
            floor = spec.floor_kwh if on[t] else spec.min_kwh
            surplus = solar[t] - load[t]
            if spec.mode == "ups":
                if not on[t]:
                    deficit = max(-surplus, 0.0)
                    d[t] = min(deficit, backed[t], spec.max_discharge_kw, max(level - spec.min_kwh, 0.0) * eta_d / dt)
                elif spec.grid_charging:
                    c[t] = min(spec.max_charge_kw, room)
                else:
                    c[t] = min(max(surplus, 0.0), spec.max_charge_kw, room)
            elif surplus > 0:
                c[t] = min(surplus, spec.max_charge_kw, room)
            else:
                serve = min(-surplus, backed[t])
                d[t] = min(serve, spec.max_discharge_kw, max(level - floor, 0.0) * eta_d / dt)
                if on[t] and spec.grid_charging and level < floor - 1e-12:
                    c[t] = min(spec.max_charge_kw, (floor - level) / (eta_c * dt))
            b[t + 1] = min(max(level + dt * (eta_c * c[t] - d[t] / eta_d), spec.min_kwh), spec.max_kwh)
        return c, d, b

    if spec.start_kwh is not None:
        c, d, b = run(spec.start_kwh)
        return BatteryPlan(c, d, b)
    # A day that repeats: start where the previous identical day ended (a fixed point of start -> end).
    start = spec.max_kwh
    for _ in range(200):
        c, d, b = run(start)
        if abs(b[-1] - start) <= 1e-10:
            break
        start = b[-1]
    c, d, b = run(start)
    return BatteryPlan(c, d, b)
