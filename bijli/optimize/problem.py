"""The day-ahead scheduling problem that every method solves.

One interface for all methods: solve(problem, method) takes the same
DayProblem whether the method is greedy, brute force, DP, LP or MILP, so
their answers and run times can be compared directly.

Phase 2 adds, all optional and off by default:
- a battery behind a UPS or hybrid inverter (BatterySpec),
- load-shedding hours, when the grid is off (grid_on) and only backed-up
  circuits keep power,
- an export limit and the TOU demand charge,
- AC units the plan may pre-cool with (ThermalLoad).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

EPS = 1e-9
INSIDE_TIE_BREAK = 0.01  # hours of "shift" per hour of offset inside the usual span


@dataclass(frozen=True)
class FlexibleLoad:
    """A flexible appliance the optimizer may move within its window.

    power_kw is the average-day power while it runs: quantity x rated power x
    the share of days it runs. A washing machine used 3 days a week counts as
    3/7 of a cycle a day, which keeps the monthly estimate right.
    """

    key: str
    name: str
    kind: str  # "pausable" (can stop and restart) or "one_go" (runs without a break)
    power_kw: float
    hours: float  # running time on a day it runs
    window: tuple[int, int]  # allowed slots [start, end)
    preferred_start: int  # slot the household usually starts it in
    run_share: float = 1.0  # share of days it runs
    on_backup: bool = False  # on a backed-up circuit, so it may run during load-shedding
    min_run_minutes: float = 0.0  # pausable loads: each time it switches on, it runs at least this long

    @property
    def energy_kwh(self) -> float:
        return self.power_kw * self.hours

    def run_slots(self, slot_hours: float) -> int:
        return max(1, math.ceil(self.hours / slot_hours - EPS))

    def run_profile(self, slot_hours: float) -> np.ndarray:
        """kWh in each slot of one uninterrupted run."""
        n = self.run_slots(slot_hours)
        profile = np.full(n, self.power_kw * slot_hours)
        profile[-1] = self.power_kw * (self.hours - (n - 1) * slot_hours)
        return profile

    def shift_hours(self, slot: int, slot_hours: float) -> float:
        """How far a slot lies from the household's usual run, in hours.

        Inside the usual span a tiny tie-break (1% of the offset) favours the
        usual front-loaded run, so an optimizer can't reshuffle it for nothing.
        """
        start = self.preferred_start
        end = start + self.run_slots(slot_hours)
        if slot < start:
            return (start - slot) * slot_hours
        if slot >= end:
            return (slot - end + 1) * slot_hours
        return INSIDE_TIE_BREAK * (slot - start) * slot_hours

    def min_on_share(self, slot_hours: float) -> float:
        """Smallest share of a slot it may run in, once on (0 means no minimum).

        Capped at the share an even run over the fewest slots would use, so a
        run whose length isn't a whole number of slots can always be placed
        (1.37 h in 15-minute slots: 6 slots at 91% each).
        """
        if self.min_run_minutes <= 0:
            return 0.0
        wanted = min(self.min_run_minutes / 60, slot_hours) / slot_hours
        exact = self.hours / slot_hours
        return min(wanted, exact / max(1, math.ceil(exact - EPS)))

    def min_on_slots(self, slot_hours: float) -> int:
        """Slots in a row it must stay on once started (1 means no rule across slots); never more than one whole run."""
        if self.min_run_minutes <= 0:
            return 1
        return max(1, min(math.ceil(self.min_run_minutes / 60 / slot_hours - EPS), self.run_slots(slot_hours)))


@dataclass(frozen=True)
class BatterySpec:
    """A battery and its inverter, with every efficiency on the AC side.

    Charging and discharging each pass through the inverter once, so
    charge_eff and discharge_eff each include the square root of the battery's
    round-trip efficiency and the inverter's efficiency (assumption B1).
    """

    capacity_kwh: float
    usable_fraction: float  # depth of discharge allowed
    charge_eff: float
    discharge_eff: float
    max_charge_kw: float
    max_discharge_kw: float
    wear_rs_per_kwh: float = 0.0  # c_w: battery price / (cycle life x usable kWh), per kWh discharged
    mode: str = "hybrid"  # "ups": discharges only during load-shedding; "hybrid": any time
    grid_charging: bool = True
    start_kwh: float | None = None  # None: the optimizer picks it; the day must end with at least as much
    reserve_kwh: float = 0.0  # kept above the minimum while the grid is on, for unplanned outages

    @property
    def min_kwh(self) -> float:
        return self.capacity_kwh * (1 - self.usable_fraction)

    @property
    def max_kwh(self) -> float:
        return self.capacity_kwh

    @property
    def usable_kwh(self) -> float:
        return self.max_kwh - self.min_kwh

    @property
    def floor_kwh(self) -> float:
        """The level the reserve asks for while the grid is on."""
        return min(self.min_kwh + self.reserve_kwh, self.max_kwh)

    @property
    def round_trip(self) -> float:
        return self.charge_eff * self.discharge_eff


@dataclass(frozen=True, eq=False)
class ThermalLoad:
    """An AC that the plan may run earlier to pre-cool the room.

    Indoor temperature follows a one-node model:
    theta_t = theta_(t-1) + (dt / tau) (outdoor_t - theta_(t-1)) - kappa * a_t * dt.
    The room must never be warmer than with the household's usual AC use
    (comfort_max_c, inf where no limit), and never colder than min_c.
    """

    key: str
    name: str
    max_kw: float
    outdoor_c: np.ndarray
    tau_hours: float
    kappa_c_per_kwh: float
    comfort_max_c: np.ndarray
    min_c: float
    habit_kw: np.ndarray  # the usual AC power in each slot
    on_backup: bool = False

    def decay(self, slot_hours: float) -> float:
        return 1 - slot_hours / self.tau_hours


@dataclass
class DayProblem:
    """One day split into slots, with everything the optimizer needs."""

    slot_hours: float
    solar_kw: np.ndarray  # S_t, for the chosen weather scenario
    fixed_load_kw: np.ndarray  # D_t: essential and comfort loads, never moved
    import_price: np.ndarray  # p_t in Rs/kWh
    export_credit: float  # r in Rs/kWh
    export_allowed: bool
    flexible: list[FlexibleLoad] = field(default_factory=list)
    import_limit_kw: float | None = None  # G; None means no limit
    shift_penalty: float = 0.25  # Rs per kWh per hour away from the usual time; breaks ties toward habits
    battery: BatterySpec | None = None
    grid_on: np.ndarray | None = None  # gamma_t: 1 when the grid is on, 0 during load-shedding
    backed_kw: np.ndarray | None = None  # the part of fixed_load_kw on backed-up circuits
    export_limit_kw: float | None = None  # E-bar; None means no limit
    demand_rate: float = 0.0  # Rs per kW of the day's highest import above demand_floor_kw
    demand_floor_kw: float = 0.0
    thermal: list[ThermalLoad] = field(default_factory=list)
    unserved_penalty: float = 500.0  # Rs per kWh of backed-up load the backup can't cover
    reserve_penalty: float = 100.0  # Rs per kWh-hour the battery sits below its reserve
    comfort_penalty: float = 200.0  # Rs per degree-hour the room is warmer than usual

    def __post_init__(self):
        self.solar_kw = np.asarray(self.solar_kw, dtype=float)
        self.fixed_load_kw = np.asarray(self.fixed_load_kw, dtype=float)
        self.import_price = np.asarray(self.import_price, dtype=float)
        if not len(self.solar_kw) == len(self.fixed_load_kw) == len(self.import_price):
            raise ValueError("Solar, load and price arrays must have one value per slot.")
        if self.surplus_value > self.import_price.min() + EPS:
            # The greedy's exchange argument needs using solar to never cost more than importing.
            raise ValueError("Export credit above the import price is not supported.")
        for load in self.flexible:
            start, end = load.window
            if not 0 <= start < end <= self.T:
                raise ValueError(f"{load.name}: window {load.window} is outside the day.")
        if self.grid_on is not None:
            self.grid_on = (np.asarray(self.grid_on, dtype=float) > 0.5).astype(float)
            if len(self.grid_on) != self.T:
                raise ValueError("grid_on needs one value per slot.")
        if self.backed_kw is not None:
            self.backed_kw = np.minimum(np.asarray(self.backed_kw, dtype=float), self.fixed_load_kw)
            if len(self.backed_kw) != self.T:
                raise ValueError("backed_kw needs one value per slot.")
        for th in self.thermal:
            for series in (th.outdoor_c, th.comfort_max_c, th.habit_kw):
                if len(series) != self.T:
                    raise ValueError(f"{th.name}: thermal series need one value per slot.")
        if self.battery is not None and self.battery.mode not in ("ups", "hybrid"):
            raise ValueError("Battery mode must be 'ups' or 'hybrid'.")

    @property
    def T(self) -> int:
        return len(self.solar_kw)

    @property
    def surplus_value(self) -> float:
        """What one kWh of surplus solar is worth if it is not used at home."""
        return self.export_credit if self.export_allowed else 0.0

    def load(self, key: str) -> FlexibleLoad:
        for load in self.flexible:
            if load.key == key:
                return load
        raise KeyError(key)

    # Load-shedding and backup -------------------------------------------------

    @property
    def gamma(self) -> np.ndarray:
        return np.ones(self.T) if self.grid_on is None else self.grid_on

    @property
    def on(self) -> np.ndarray:
        """True in slots with grid power."""
        return self.gamma > 0.5

    @property
    def has_outages(self) -> bool:
        return not bool(self.on.all())

    @property
    def hybrid(self) -> bool:
        return self.battery is not None and self.battery.mode == "hybrid"

    @property
    def available_solar(self) -> np.ndarray:
        """Solar the home can use: a grid-tied inverter shuts down during load-shedding; a hybrid keeps running."""
        if self.hybrid:
            return self.solar_kw
        return np.where(self.on, self.solar_kw, 0.0)

    @property
    def backed(self) -> np.ndarray:
        return np.zeros(self.T) if self.backed_kw is None else self.backed_kw

    @property
    def served_fixed_kw(self) -> np.ndarray:
        """Fixed load that has power: all of it with the grid on, only backed-up circuits during load-shedding."""
        return np.where(self.on, self.fixed_load_kw, self.backed)

    def can_run(self, load: FlexibleLoad | ThermalLoad) -> np.ndarray:
        """Slots where a flexible load or an AC may draw power."""
        if load.on_backup and self.battery is not None:
            return np.ones(self.T, dtype=bool)
        return self.on.copy()

    def allowed_slots(self, load: FlexibleLoad) -> list[int]:
        ok = self.can_run(load)
        return [t for t in range(*load.window) if ok[t]]

    def one_go_starts(self, load: FlexibleLoad) -> list[int]:
        """Start slots whose whole run fits in the window and avoids load-shedding."""
        n = load.run_slots(self.slot_hours)
        ok = self.can_run(load)
        return [s for s in range(load.window[0], load.window[1] - n + 1) if ok[s : s + n].all()]

    @property
    def thermal_habit_kw(self) -> np.ndarray:
        """Usual AC power, switched off where an AC has no power."""
        total = np.zeros(self.T)
        for th in self.thermal:
            total += np.where(self.can_run(th), th.habit_kw, 0.0)
        return total


@dataclass
class Placement:
    """Where one flexible load runs: kWh in each slot."""

    key: str
    energy_kwh: np.ndarray
    feasible: bool = True
    solar_kwh: float = 0.0  # part of its energy expected to come from solar surplus
    note: str = ""

    def slots(self) -> list[int]:
        return [int(t) for t in np.flatnonzero(self.energy_kwh > 1e-7)]


@dataclass
class BatteryPlan:
    """Battery power in each slot (AC side) and its charge at each slot boundary."""

    charge_kw: np.ndarray
    discharge_kw: np.ndarray
    level_kwh: np.ndarray  # T + 1 values: the start of the day, then the end of each slot

    @property
    def start_kwh(self) -> float:
        return float(self.level_kwh[0])

    @property
    def end_kwh(self) -> float:
        return float(self.level_kwh[-1])


@dataclass
class ThermalPlan:
    power_kw: np.ndarray
    indoor_c: np.ndarray  # T + 1 values


@dataclass
class Schedule:
    method: str
    placements: dict[str, Placement]
    solve_ms: float = 0.0
    money_rs: float = 0.0  # imports minus export credit for the day
    objective_rs: float = 0.0  # money plus battery wear, demand charge, penalties and the small shift penalty
    battery: BatteryPlan | None = None
    thermal: dict[str, ThermalPlan] = field(default_factory=dict)
    status: str = "ok"  # "optimal", "heuristic", "relaxation" (a lower bound, not a usable plan) or "failed"
    bound_rs: float | None = None  # proven lower bound on the objective, where the method gives one
    marginal_value: np.ndarray | None = None  # lambda_t: Rs per kWh of extra load in each slot (LP duals)
    stats: dict = field(default_factory=dict)

    @property
    def feasible(self) -> bool:
        return all(p.feasible for p in self.placements.values())

    @property
    def relaxed(self) -> bool:
        return self.status == "relaxation"
