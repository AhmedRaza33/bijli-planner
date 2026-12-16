"""Energy balance for one day, its cost, and schedule checks.

In every slot, solar first serves the household's load. The battery adds to
the load when it charges and serves backed-up load when it discharges. What
is left over is exported (or curtailed if export is not allowed or above
the export limit), and any shortfall is imported from the grid. During
load-shedding nothing is imported or exported: only backed-up circuits have
power, and a shortfall there is load the backup can't serve.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .problem import BatteryPlan, DayProblem, Schedule, ThermalLoad, ThermalPlan

TOL = 1e-6


@dataclass
class DayFlows:
    slot_hours: float
    solar_kw: np.ndarray  # solar the home can use (zero during load-shedding without a hybrid inverter)
    fixed_kw: np.ndarray  # fixed load that has power
    flexible_kw: np.ndarray
    import_kw: np.ndarray
    export_kw: np.ndarray
    curtailed_kw: np.ndarray
    import_price: np.ndarray
    export_credit: float
    thermal_kw: np.ndarray | None = None  # ACs on the pre-cooling model
    charge_kw: np.ndarray | None = None
    discharge_kw: np.ndarray | None = None
    battery_kwh: np.ndarray | None = None  # T + 1 values, or None without a battery
    unserved_kw: np.ndarray | None = None
    grid_on: np.ndarray | None = None

    def __post_init__(self):
        T = len(self.solar_kw)
        for name in ("thermal_kw", "charge_kw", "discharge_kw", "unserved_kw"):
            if getattr(self, name) is None:
                setattr(self, name, np.zeros(T))
        if self.grid_on is None:
            self.grid_on = np.ones(T)

    @property
    def load_kw(self) -> np.ndarray:
        return self.fixed_kw + self.flexible_kw + self.thermal_kw

    @property
    def self_use_kw(self) -> np.ndarray:
        """Solar used on site, by the load or to charge the battery."""
        return self.solar_kw - self.export_kw - self.curtailed_kw

    def _kwh(self, series: np.ndarray) -> float:
        return float(series.sum() * self.slot_hours)

    @property
    def import_kwh(self) -> float:
        return self._kwh(self.import_kw)

    @property
    def export_kwh(self) -> float:
        return self._kwh(self.export_kw)

    @property
    def load_kwh(self) -> float:
        return self._kwh(self.load_kw)

    @property
    def solar_kwh(self) -> float:
        return self._kwh(self.solar_kw)

    @property
    def self_use_kwh(self) -> float:
        return self._kwh(self.self_use_kw)

    @property
    def charge_kwh(self) -> float:
        return self._kwh(self.charge_kw)

    @property
    def discharge_kwh(self) -> float:
        return self._kwh(self.discharge_kw)

    @property
    def unserved_kwh(self) -> float:
        return self._kwh(self.unserved_kw)

    @property
    def outage_hours(self) -> float:
        return float((self.grid_on < 0.5).sum() * self.slot_hours)

    @property
    def max_import_kw(self) -> float:
        return float(self.import_kw.max()) if len(self.import_kw) else 0.0

    @property
    def cost_rs(self) -> float:
        """Imports minus export credit for the day, before adjustments and tax."""
        return float(
            (self.import_price * self.import_kw).sum() * self.slot_hours
            - self.export_credit * self.export_kwh
        )


def flexible_kw(problem: DayProblem, energy_by_key: dict[str, np.ndarray]) -> np.ndarray:
    total = np.zeros(problem.T)
    for energy in energy_by_key.values():
        total += np.asarray(energy, dtype=float)
    return total / problem.slot_hours


def thermal_kw(problem: DayProblem, thermal: dict[str, ThermalPlan] | None) -> np.ndarray:
    """AC power on the pre-cooling model: the plan's where given, else the usual pattern."""
    total = np.zeros(problem.T)
    for th in problem.thermal:
        if thermal and th.key in thermal:
            total += np.asarray(thermal[th.key].power_kw, dtype=float)
        else:
            total += np.where(problem.can_run(th), th.habit_kw, 0.0)
    return total


def backed_load_kw(problem: DayProblem, energy_by_key: dict[str, np.ndarray], thermal: dict[str, ThermalPlan] | None) -> np.ndarray:
    """Load on backed-up circuits: the only load a battery may serve."""
    total = problem.backed.copy()
    for load in problem.flexible:
        if load.on_backup and load.key in energy_by_key:
            total += np.asarray(energy_by_key[load.key], dtype=float) / problem.slot_hours
    for th in problem.thermal:
        if th.on_backup:
            power = thermal[th.key].power_kw if thermal and th.key in thermal else np.where(problem.can_run(th), th.habit_kw, 0.0)
            total += np.asarray(power, dtype=float)
    return total


def flows(
    problem: DayProblem,
    energy_by_key: dict[str, np.ndarray],
    battery: BatteryPlan | None = None,
    thermal: dict[str, ThermalPlan] | None = None,
) -> DayFlows:
    T = problem.T
    on = problem.on
    solar = problem.available_solar
    fixed = problem.served_fixed_kw
    flex = flexible_kw(problem, energy_by_key)
    th = thermal_kw(problem, thermal)
    charge = np.zeros(T) if battery is None else np.asarray(battery.charge_kw, dtype=float)
    discharge = np.zeros(T) if battery is None else np.asarray(battery.discharge_kw, dtype=float)
    net = fixed + flex + th + charge - discharge - solar
    surplus = np.maximum(-net, 0.0)
    if problem.export_allowed:
        export = np.where(on, surplus, 0.0)
        if problem.export_limit_kw is not None:
            export = np.minimum(export, problem.export_limit_kw)
    else:
        export = np.zeros(T)
    return DayFlows(
        slot_hours=problem.slot_hours,
        solar_kw=solar.copy(),
        fixed_kw=fixed.copy(),
        flexible_kw=flex,
        import_kw=np.where(on, np.maximum(net, 0.0), 0.0),
        export_kw=export,
        curtailed_kw=surplus - export,
        import_price=problem.import_price.copy(),
        export_credit=problem.export_credit if problem.export_allowed else 0.0,
        thermal_kw=th,
        charge_kw=charge,
        discharge_kw=discharge,
        battery_kwh=None if battery is None else np.asarray(battery.level_kwh, dtype=float),
        unserved_kw=np.where(on, 0.0, np.maximum(net, 0.0)),
        grid_on=problem.gamma.copy(),
    )


def simulate_room(th: ThermalLoad, power_kw: np.ndarray, slot_hours: float) -> np.ndarray:
    """Indoor temperature at each slot boundary, for a day that repeats (periodic steady state)."""
    rho = th.decay(slot_hours)
    gain = slot_hours / th.tau_hours
    power = np.asarray(power_kw, dtype=float)

    def run(start: float) -> np.ndarray:
        theta = np.empty(len(power) + 1)
        theta[0] = start
        for t in range(len(power)):
            theta[t + 1] = rho * theta[t] + gain * th.outdoor_c[t] - th.kappa_c_per_kwh * slot_hours * power[t]
        return theta

    drift = run(0.0)[-1]  # theta_T = rho^T theta_0 + drift
    return run(drift / (1 - rho ** len(power)))


def shift_penalty_rs(problem: DayProblem, energy_by_key: dict[str, np.ndarray]) -> float:
    """The small comfort cost of running flexible loads away from their usual time."""
    if problem.shift_penalty == 0:
        return 0.0
    total = 0.0
    for load in problem.flexible:
        energy = np.asarray(energy_by_key.get(load.key, np.zeros(problem.T)))
        used = np.flatnonzero(energy > TOL)
        if not len(used):
            continue
        if load.kind == "one_go":
            hours = abs(int(used[0]) - load.preferred_start) * problem.slot_hours
            total += problem.shift_penalty * float(energy.sum()) * hours
        else:
            total += sum(
                problem.shift_penalty * float(energy[t]) * load.shift_hours(int(t), problem.slot_hours) for t in used
            )
    return total


def wear_rs(problem: DayProblem, battery: BatteryPlan | None) -> float:
    if battery is None or problem.battery is None:
        return 0.0
    return problem.battery.wear_rs_per_kwh * float(np.asarray(battery.discharge_kw).sum()) * problem.slot_hours


def demand_rs(problem: DayProblem, day: DayFlows) -> float:
    """The TOU fixed charge above its floor, as a share for one day."""
    if problem.demand_rate <= 0:
        return 0.0
    return problem.demand_rate * max(day.max_import_kw - problem.demand_floor_kw, 0.0)


def reserve_shortfall(problem: DayProblem, battery: BatteryPlan | None) -> float:
    """kWh-hours the battery spends below its reserve while the grid is on."""
    if battery is None or problem.battery is None or problem.battery.reserve_kwh <= 0:
        return 0.0
    ends = np.asarray(battery.level_kwh, dtype=float)[1:]
    short = np.maximum(problem.battery.floor_kwh - ends, 0.0)
    return float((short * problem.on).sum() * problem.slot_hours)


def room_temperatures(problem: DayProblem, thermal: dict[str, ThermalPlan] | None) -> dict[str, np.ndarray]:
    out = {}
    for th in problem.thermal:
        if thermal and th.key in thermal:
            out[th.key] = np.asarray(thermal[th.key].indoor_c, dtype=float)
        else:
            out[th.key] = simulate_room(th, np.where(problem.can_run(th), th.habit_kw, 0.0), problem.slot_hours)
    return out


def comfort_excess(problem: DayProblem, thermal: dict[str, ThermalPlan] | None) -> float:
    """Degree-hours the rooms are warmer than with the usual AC use."""
    total = 0.0
    for th in problem.thermal:
        theta = room_temperatures(problem, thermal)[th.key][1:]
        limit = np.asarray(th.comfort_max_c, dtype=float)
        finite = np.isfinite(limit)
        total += float(np.maximum(theta[finite] - limit[finite], 0.0).sum() * problem.slot_hours)
    return total


def objective_parts(
    problem: DayProblem,
    energy_by_key: dict[str, np.ndarray],
    battery: BatteryPlan | None = None,
    thermal: dict[str, ThermalPlan] | None = None,
) -> dict[str, float]:
    day = flows(problem, energy_by_key, battery, thermal)
    return {
        "money": day.cost_rs,
        "shift": shift_penalty_rs(problem, energy_by_key),
        "wear": wear_rs(problem, battery),
        "demand": demand_rs(problem, day),
        "unserved": problem.unserved_penalty * day.unserved_kwh,
        "reserve": problem.reserve_penalty * reserve_shortfall(problem, battery),
        "comfort": problem.comfort_penalty * comfort_excess(problem, thermal),
    }


def objective_rs(
    problem: DayProblem,
    energy_by_key: dict[str, np.ndarray],
    battery: BatteryPlan | None = None,
    thermal: dict[str, ThermalPlan] | None = None,
) -> tuple[float, float]:
    """Money cost, and the full objective every method minimizes."""
    parts = objective_parts(problem, energy_by_key, battery, thermal)
    return parts["money"], float(sum(parts.values()))


def _blocks(used: np.ndarray) -> list[tuple[int, int]]:
    """Maximal runs of consecutive slots, as (first, last)."""
    blocks: list[tuple[int, int]] = []
    for t in used:
        t = int(t)
        if blocks and t == blocks[-1][1] + 1:
            blocks[-1] = (blocks[-1][0], t)
        else:
            blocks.append((t, t))
    return blocks


def check_battery(problem: DayProblem, schedule: Schedule) -> list[str]:
    spec, plan = problem.battery, schedule.battery
    if plan is None:
        return []
    if spec is None:
        return ["The schedule runs a battery the home doesn't have."]
    T, dt = problem.T, problem.slot_hours
    c = np.asarray(plan.charge_kw, dtype=float)
    d = np.asarray(plan.discharge_kw, dtype=float)
    b = np.asarray(plan.level_kwh, dtype=float)
    if len(c) != T or len(d) != T or len(b) != T + 1:
        return ["Battery plan has the wrong number of slots."]
    problems: list[str] = []
    tol = 1e-5
    if (c < -tol).any() or (d < -tol).any():
        problems.append("Battery power can't be negative.")
    if (c > spec.max_charge_kw + tol).any():
        problems.append(f"Battery charges faster than {spec.max_charge_kw:g} kW.")
    if (d > spec.max_discharge_kw + tol).any():
        problems.append(f"Battery discharges faster than {spec.max_discharge_kw:g} kW.")
    if (b < spec.min_kwh - tol).any() or (b > spec.max_kwh + tol).any():
        problems.append(f"Battery charge leaves its {spec.min_kwh:.2f}-{spec.max_kwh:.2f} kWh range.")
    expected = b[:-1] + dt * (spec.charge_eff * c - d / spec.discharge_eff)
    if np.abs(expected - b[1:]).max() > 1e-4 * max(1.0, spec.capacity_kwh):
        problems.append("Battery charge doesn't follow its charge and discharge.")
    if b[-1] < b[0] - 1e-4:
        problems.append(f"The battery ends the day at {b[-1]:.2f} kWh, below its start of {b[0]:.2f} kWh.")
    if spec.start_kwh is not None and abs(b[0] - spec.start_kwh) > 1e-4:
        problems.append(f"The battery must start the day at {spec.start_kwh:.2f} kWh.")
    if spec.mode == "ups" and (d[problem.on] > tol).any():
        problems.append("A UPS battery may only discharge during load-shedding.")
    energy = {k: p.energy_kwh for k, p in schedule.placements.items() if p.feasible}
    backed = backed_load_kw(problem, energy, schedule.thermal)
    if (d > backed + 1e-4).any():
        problems.append("The battery serves more than the backed-up circuits draw.")
    if not spec.grid_charging or problem.has_outages:
        load = problem.served_fixed_kw + flexible_kw(problem, energy) + thermal_kw(problem, schedule.thermal)
        spare = np.maximum(problem.available_solar - load + d, 0.0)
        solar_only = ~problem.on if spec.grid_charging else np.ones(T, dtype=bool)
        if (c[solar_only] > spare[solar_only] + 1e-4).any():
            problems.append("The battery charges from the grid where only solar may charge it.")
    return problems


def check_schedule(problem: DayProblem, schedule: Schedule) -> list[str]:
    """Every way a schedule breaks a requirement. An empty list means it is valid.

    Loads the method could not place are reported as unplaced; the others
    must meet their energy, window, power, run and backup rules, and together
    they must respect the import limit and the battery's limits. Comfort,
    reserve and unserved backup load are soft: the planner reports them.
    """
    problems: list[str] = []
    dt = problem.slot_hours
    for load in problem.flexible:
        placement = schedule.placements.get(load.key)
        if placement is None:
            problems.append(f"{load.name}: missing from the schedule.")
            continue
        if not placement.feasible:
            problems.append(f"{load.name}: not placed ({placement.note}).")
            continue
        energy = np.asarray(placement.energy_kwh, dtype=float)
        start, end = load.window
        if (energy < -TOL).any():
            problems.append(f"{load.name}: negative energy.")
        if abs(energy.sum() - load.energy_kwh) > TOL * max(1.0, load.energy_kwh):
            problems.append(f"{load.name}: gets {energy.sum():.4f} kWh but needs {load.energy_kwh:.4f} kWh.")
        outside = np.r_[energy[:start], energy[end:]]
        if (outside > TOL).any():
            problems.append(f"{load.name}: runs outside its window.")
        if (energy > load.power_kw * dt + TOL).any():
            problems.append(f"{load.name}: draws more than its rated power in a slot.")
        if ((energy > TOL) & ~problem.can_run(load)).any():
            problems.append(f"{load.name}: runs during load-shedding without backup.")
        used = np.flatnonzero(energy > TOL)
        if load.kind == "one_go":
            if len(used):
                profile = load.run_profile(dt)
                s = int(used[0])
                expected = np.zeros(problem.T)
                if s + len(profile) <= problem.T:
                    expected[s : s + len(profile)] = profile
                if np.abs(expected - energy).max() > TOL:
                    problems.append(f"{load.name}: must run in one go, without a break.")
        elif load.min_run_minutes > 0 and len(used):
            least = load.min_on_share(dt) * load.power_kw * dt
            if (energy[used] < least - 1e-6).any():
                problems.append(f"{load.name}: runs for less than {load.min_run_minutes:g} minutes at a time.")
            k = load.min_on_slots(dt)
            if k > 1 and any(last - first + 1 < k for first, last in _blocks(used)):
                problems.append(f"{load.name}: switches off before {load.min_run_minutes:g} minutes.")
    for th in problem.thermal:
        plan = schedule.thermal.get(th.key)
        if plan is None:
            continue
        power = np.asarray(plan.power_kw, dtype=float)
        if (power < -1e-6).any() or (power > th.max_kw * problem.can_run(th) + 1e-6).any():
            problems.append(f"{th.name}: runs outside its power range or without power.")
        if (np.asarray(plan.indoor_c) < th.min_c - 1e-4).any():
            problems.append(f"{th.name}: cools the room below {th.min_c:.1f} C.")
    problems += check_battery(problem, schedule)
    if problem.import_limit_kw is not None and schedule.feasible:
        energy_by_key = {k: p.energy_kwh for k, p in schedule.placements.items()}
        peak = flows(problem, energy_by_key, schedule.battery, schedule.thermal).max_import_kw
        if peak > problem.import_limit_kw + 1e-5:
            problems.append(f"Imports reach {peak:.2f} kW, above the {problem.import_limit_kw:g} kW limit.")
    return problems
