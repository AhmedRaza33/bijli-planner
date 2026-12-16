"""The day problem as a linear program (LP), or a mixed-integer one (MILP).

    minimize   c . z
    subject to A_eq z = b_eq,  A_ub z <= b_ub,  lb <= z <= ub,  some z integer

Every slot t has these variables (kW unless noted):
  g_t  grid import for the home            e_t  export
  q_t  curtailed solar                     u_t  backed-up load left unserved (load-shedding only)
  cs_t solar into the battery              h_t  grid into the battery
  d_t  battery discharge                   b_t  battery charge at the end of the slot (kWh)
  x_it share of slot t a pausable load i runs, in [0, 1]
  y_js 1 if one-go load j starts in slot s (binary: this makes it a MILP)
  a_kt, theta_kt  power and indoor temperature of AC k on the pre-cooling model
  M    the day's highest import above the TOU demand floor

The energy balance of slot t is
  g + d + u - q - cs - e - sum_i P_i x_it - sum_j (run of j)/dt - sum_k a_kt = D_t - S_t
and its dual lambda_t, divided by dt, is the value of one more kWh in slot
t: the "price" the optimal plan really faces at that hour. The planner uses
it to explain decisions.

Without one-go loads (and minimum run times) the model is a pure LP; with
them it is a MILP. Relaxing the integers gives a lower bound.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
from scipy import sparse

from .problem import BatteryPlan, DayProblem, Placement, ThermalPlan

INF = math.inf


@dataclass
class LinearModel:
    names: list[str]
    c: np.ndarray
    lb: np.ndarray
    ub: np.ndarray
    integer: np.ndarray  # bool per variable
    A_eq: sparse.csr_matrix
    b_eq: np.ndarray
    eq_names: list[str]
    A_ub: sparse.csr_matrix
    b_ub: np.ndarray
    ub_names: list[str]
    constant: float = 0.0
    index: dict = field(default_factory=dict)  # how to read a solution back

    @property
    def n(self) -> int:
        return len(self.c)

    @property
    def has_integers(self) -> bool:
        return bool(self.integer.any())

    def relaxed(self) -> LinearModel:
        copy = LinearModel(**{k: getattr(self, k) for k in self.__dataclass_fields__})
        copy.integer = np.zeros(self.n, dtype=bool)
        return copy

    @property
    def sos1_groups(self) -> list[list[int]]:
        """Variables of which exactly one is 1: each one-go appliance's start times, in time order."""
        groups = []
        for kind, variables, _ in self.index.get("loads", {}).values():
            if kind == "one_go" and len(variables) > 1:
                groups.append([variables[s] for s in sorted(variables)])
        return groups

    def with_integers_fixed(self, x: np.ndarray) -> LinearModel:
        """The LP left when every integer variable is fixed at its value in x (for duals after a MILP)."""
        copy = self.relaxed()
        rounded = np.round(x)
        copy.lb = np.where(self.integer, rounded, self.lb)
        copy.ub = np.where(self.integer, rounded, self.ub)
        return copy


class ModelBuilder:
    def __init__(self):
        self.names: list[str] = []
        self.c: list[float] = []
        self.lb: list[float] = []
        self.ub: list[float] = []
        self.integer: list[bool] = []
        self.eq_rows: list[tuple[dict[int, float], float, str]] = []
        self.ub_rows: list[tuple[dict[int, float], float, str]] = []

    def var(self, name: str, lb: float = 0.0, ub: float = INF, cost: float = 0.0, integer: bool = False) -> int:
        self.names.append(name)
        self.c.append(float(cost))
        self.lb.append(float(lb))
        self.ub.append(float(ub))
        self.integer.append(bool(integer))
        return len(self.names) - 1

    def eq(self, coeffs: dict[int, float], rhs: float, name: str) -> int:
        self.eq_rows.append((coeffs, float(rhs), name))
        return len(self.eq_rows) - 1

    def le(self, coeffs: dict[int, float], rhs: float, name: str) -> int:
        self.ub_rows.append((coeffs, float(rhs), name))
        return len(self.ub_rows) - 1

    @staticmethod
    def _matrix(rows, n: int) -> tuple[sparse.csr_matrix, np.ndarray, list[str]]:
        data, cols, ptr = [], [], [0]
        for coeffs, _, _ in rows:
            for j, v in coeffs.items():
                if v != 0:
                    cols.append(j)
                    data.append(v)
            ptr.append(len(cols))
        A = sparse.csr_matrix((np.array(data, dtype=float), np.array(cols, dtype=int), np.array(ptr)), shape=(len(rows), n))
        return A, np.array([r[1] for r in rows], dtype=float), [r[2] for r in rows]

    def build(self, index: dict) -> LinearModel:
        n = len(self.names)
        A_eq, b_eq, eq_names = self._matrix(self.eq_rows, n)
        A_ub, b_ub, ub_names = self._matrix(self.ub_rows, n)
        return LinearModel(
            names=self.names,
            c=np.array(self.c),
            lb=np.array(self.lb),
            ub=np.array(self.ub),
            integer=np.array(self.integer, dtype=bool),
            A_eq=A_eq,
            b_eq=b_eq,
            eq_names=eq_names,
            A_ub=A_ub,
            b_ub=b_ub,
            ub_names=ub_names,
            index=index,
        )


def _add(row: dict[int, float], j: int, v: float) -> None:
    row[j] = row.get(j, 0.0) + v


def build_day_model(problem: DayProblem, relax: bool = False) -> tuple[LinearModel, dict[str, Placement]]:
    """The LP/MILP of one day, and the loads that can't be placed at all (left out of the model)."""
    m = ModelBuilder()
    T, dt = problem.T, problem.slot_hours
    on = problem.on
    solar = problem.available_solar
    fixed = problem.served_fixed_kw
    spec = problem.battery
    limit = problem.import_limit_kw
    integer = not relax
    index: dict = {"slots": T}
    balance = [dict() for _ in range(T)]  # coefficient rows of the energy balance
    to_backed = [dict() for _ in range(T)]  # load on backed-up circuits that is a decision

    # Grid, export, curtailment, unserved load.
    g = [m.var(f"g[{t}]", 0, (INF if limit is None else limit) if on[t] else 0, problem.import_price[t] * dt) for t in range(T)]
    for t in range(T):
        _add(balance[t], g[t], 1)
    e = [None] * T
    if problem.export_allowed:
        cap = INF if problem.export_limit_kw is None else problem.export_limit_kw
        for t in range(T):
            if on[t]:
                e[t] = m.var(f"e[{t}]", 0, cap, -problem.export_credit * dt)
                _add(balance[t], e[t], -1)
    q = [None] * T
    for t in range(T):
        if solar[t] > 0:
            q[t] = m.var(f"q[{t}]", 0, solar[t])
            _add(balance[t], q[t], -1)
    u = [None] * T
    for t in range(T):
        if not on[t]:
            u[t] = m.var(f"u[{t}]", 0, INF, problem.unserved_penalty * dt)
            _add(balance[t], u[t], 1)
    index.update(g=g, e=e, q=q, u=u)

    # Flexible loads.
    unplaceable: dict[str, Placement] = {}
    loads = {}
    for load in problem.flexible:
        if load.kind == "one_go":
            starts = problem.one_go_starts(load)
            if not starts:
                unplaceable[load.key] = Placement(load.key, np.zeros(T), feasible=False, note=_why_not(problem, "no start time in its window fits"))
                continue
            profile = load.run_profile(dt)
            ys = {}
            for s in starts:
                shift = abs(s - load.preferred_start) * dt
                y = m.var(f"y[{load.key},{s}]", 0, 1, problem.shift_penalty * load.energy_kwh * shift, integer)
                ys[s] = y
                for k, kwh in enumerate(profile):
                    _add(balance[s + k], y, -kwh / dt)
                    if load.on_backup:
                        _add(to_backed[s + k], y, -kwh / dt)
            m.eq(dict.fromkeys(ys.values(), 1.0), 1.0, f"once[{load.key}]")
            loads[load.key] = ("one_go", ys, profile)
        else:
            slots = problem.allowed_slots(load)
            per_slot = load.power_kw * dt
            if per_slot * len(slots) < load.energy_kwh - 1e-9:
                unplaceable[load.key] = Placement(load.key, np.zeros(T), feasible=False, note=_why_not(problem, "its window can't supply enough energy"))
                continue
            xs = {}
            for t in slots:
                cost = problem.shift_penalty * per_slot * load.shift_hours(t, dt)
                xs[t] = m.var(f"x[{load.key},{t}]", 0, 1, cost)
                _add(balance[t], xs[t], -load.power_kw)
                if load.on_backup:
                    _add(to_backed[t], xs[t], -load.power_kw)
            m.eq({x: per_slot for x in xs.values()}, load.energy_kwh, f"energy[{load.key}]")
            if load.min_run_minutes > 0:
                _min_run(m, load, xs, dt, integer)
            loads[load.key] = ("pausable", xs, per_slot)
    index["loads"] = loads

    # ACs that may pre-cool.
    thermal = {}
    for th in problem.thermal:
        ok = problem.can_run(th)
        rho, gain = th.decay(dt), dt / th.tau_hours
        a = [m.var(f"a[{th.key},{t}]", 0, th.max_kw if ok[t] else 0) for t in range(T)]
        start = m.var(f"theta0[{th.key}]", th.min_c, INF)
        theta = [m.var(f"theta[{th.key},{t}]", th.min_c, INF) for t in range(T)]
        for t in range(T):
            previous = start if t == 0 else theta[t - 1]
            m.eq({theta[t]: 1.0, previous: -rho, a[t]: th.kappa_c_per_kwh * dt}, gain * th.outdoor_c[t], f"room[{th.key},{t}]")
            _add(balance[t], a[t], -1)
            if th.on_backup:
                _add(to_backed[t], a[t], -1)
            if math.isfinite(th.comfort_max_c[t]):
                v = m.var(f"warm[{th.key},{t}]", 0, INF, problem.comfort_penalty * dt)
                m.le({theta[t]: 1.0, v: -1.0}, th.comfort_max_c[t], f"comfort[{th.key},{t}]")
        m.eq({theta[-1]: 1.0, start: -1.0}, 0.0, f"room_repeats[{th.key}]")
        thermal[th.key] = (a, start, theta)
    index["thermal"] = thermal

    # Battery.
    h = [None] * T
    cs = [None] * T
    d = [None] * T
    if spec is not None:
        b0_lo, b0_hi = (spec.start_kwh, spec.start_kwh) if spec.start_kwh is not None else (spec.min_kwh, spec.max_kwh)
        b_start = m.var("b_start", b0_lo, b0_hi)
        b = [m.var(f"b[{t}]", spec.min_kwh, spec.max_kwh) for t in range(T)]
        for t in range(T):
            if solar[t] > 0:
                cs[t] = m.var(f"cs[{t}]", 0, min(spec.max_charge_kw, solar[t]))
                _add(balance[t], cs[t], -1)
            if spec.grid_charging and on[t]:
                h[t] = m.var(f"h[{t}]", 0, spec.max_charge_kw, problem.import_price[t] * dt)
            discharge_cap = 0.0 if (spec.mode == "ups" and on[t]) else spec.max_discharge_kw
            d[t] = m.var(f"d[{t}]", 0, discharge_cap, spec.wear_rs_per_kwh * dt)
            _add(balance[t], d[t], 1)
            previous = b_start if t == 0 else b[t - 1]
            row = {b[t]: 1.0, previous: -1.0, d[t]: dt / spec.discharge_eff}
            for var in (cs[t], h[t]):
                if var is not None:
                    row[var] = -dt * spec.charge_eff
            m.eq(row, 0.0, f"battery[{t}]")
            if cs[t] is not None and h[t] is not None:
                m.le({cs[t]: 1.0, h[t]: 1.0}, spec.max_charge_kw, f"charge_cap[{t}]")
            if cs[t] is not None and q[t] is not None:
                m.le({cs[t]: 1.0, q[t]: 1.0}, solar[t], f"solar_split[{t}]")
            # The battery only feeds backed-up circuits.
            row = {d[t]: 1.0}
            for var, v in to_backed[t].items():
                _add(row, var, v)
            m.le(row, problem.backed[t], f"backed[{t}]")
            if spec.reserve_kwh > 0 and on[t]:
                short = m.var(f"short[{t}]", 0, INF, problem.reserve_penalty * dt)
                m.le({b[t]: -1.0, short: -1.0}, -spec.floor_kwh, f"reserve[{t}]")
            if limit is not None and h[t] is not None:
                m.le({g[t]: 1.0, h[t]: 1.0}, limit, f"import_cap[{t}]")
        m.le({b_start: 1.0, b[-1]: -1.0}, 0.0, "end_of_day")
        if not spec.grid_charging:
            # Charge only from spare solar: in a slot that imports, the battery doesn't charge.
            biggest = _largest_load(problem)
            for t in range(T):
                if on[t] and cs[t] is not None:
                    w = m.var(f"importing[{t}]", 0, 1, 0.0, integer)
                    m.le({g[t]: 1.0, w: -biggest[t]}, 0.0, f"import_switch[{t}]")
                    m.le({cs[t]: 1.0, w: min(spec.max_charge_kw, solar[t])}, min(spec.max_charge_kw, solar[t]), f"charge_switch[{t}]")
        index.update(b_start=b_start, b=b)
    index.update(h=h, cs=cs, d=d)

    # TOU demand charge: M >= imports above the floor.
    if problem.demand_rate > 0:
        peak = m.var("M", 0, INF, problem.demand_rate)
        for t in range(T):
            if on[t]:
                row = {g[t]: 1.0, peak: -1.0}
                if h[t] is not None:
                    row[h[t]] = 1.0
                m.le(row, problem.demand_floor_kw, f"demand[{t}]")
        index["M"] = peak

    index["balance"] = [m.eq(balance[t], fixed[t] - solar[t], f"balance[{t}]") for t in range(T)]
    return m.build(index), unplaceable


def _why_not(problem: DayProblem, what: str) -> str:
    limits = []
    if problem.import_limit_kw is not None:
        limits.append("under the import limit")
    if problem.has_outages:
        limits.append("outside load-shedding")
    return f"{what} {' and '.join(limits)}" if limits else what


def _largest_load(problem: DayProblem) -> np.ndarray:
    """An upper bound on the home's load in each slot (big-M for the import switch)."""
    flex = sum(load.power_kw for load in problem.flexible)
    ac = sum(th.max_kw for th in problem.thermal)
    return problem.served_fixed_kw + flex + ac + 1.0


def _min_run(m: ModelBuilder, load, xs: dict[int, int], dt: float, integer: bool) -> None:
    """Once on, a pausable load runs at least min_run_minutes: a share of the slot, and enough slots in a row."""
    share = load.min_on_share(dt)
    k = load.min_on_slots(dt)
    z = {t: m.var(f"on[{load.key},{t}]", 0, 1, 0.0, integer) for t in xs}
    for t, x in xs.items():
        m.le({x: 1.0, z[t]: -1.0}, 0.0, f"on_if_used[{load.key},{t}]")
        m.le({x: -1.0, z[t]: share}, 0.0, f"least_share[{load.key},{t}]")
    if k > 1:
        for t in xs:
            # w_t >= z_t - z_(t-1): it switches on in slot t; then it stays on for k slots.
            w = m.var(f"start[{load.key},{t}]", 0, 1)
            switch = {z[t]: 1.0, w: -1.0}
            if t - 1 in z:
                switch[z[t - 1]] = -1.0
            m.le(switch, 0.0, f"switch_on[{load.key},{t}]")
            stay = {w: float(k)}
            for tau in range(t, t + k):
                if tau in z:
                    stay[z[tau]] = stay.get(z[tau], 0.0) - 1.0
            m.le(stay, 0.0, f"stay_on[{load.key},{t}]")


@dataclass
class Decoded:
    placements: dict[str, Placement]
    battery: BatteryPlan | None
    thermal: dict[str, ThermalPlan]
    marginal_value: np.ndarray | None
    fractional: list[str]  # one-go loads split across starts (only in a relaxation)


def decode(problem: DayProblem, model: LinearModel, x: np.ndarray, duals_eq: np.ndarray | None, unplaceable: dict[str, Placement]) -> Decoded:
    T, dt = problem.T, problem.slot_hours
    idx = model.index
    placements = dict(unplaceable)
    fractional = []
    solar = problem.available_solar
    for key, (kind, variables, extra) in idx["loads"].items():
        energy = np.zeros(T)
        if kind == "pausable":
            for t, j in variables.items():
                energy[t] = max(x[j], 0.0) * extra
        else:
            weights = {s: max(x[j], 0.0) for s, j in variables.items()}
            if max(weights.values()) < 1 - 1e-6:
                fractional.append(key)
            for s, w in weights.items():
                energy[s : s + len(extra)] += w * extra
        placements[key] = Placement(key, energy)
    battery = None
    if problem.battery is not None:
        spec = problem.battery
        charge = np.array([sum(x[v] for v in (idx["cs"][t], idx["h"][t]) if v is not None) for t in range(T)])
        discharge = np.array([x[idx["d"][t]] for t in range(T)])
        level = np.r_[x[idx["b_start"]], [x[j] for j in idx["b"]]]
        battery = BatteryPlan(np.maximum(charge, 0.0), np.maximum(discharge, 0.0), np.clip(level, spec.min_kwh, spec.max_kwh))
    thermal = {}
    for key, (a, start, theta) in idx["thermal"].items():
        thermal[key] = ThermalPlan(np.maximum(np.array([x[j] for j in a]), 0.0), np.r_[x[start], [x[j] for j in theta]])
    marginal = None
    if duals_eq is not None:
        marginal = np.array([duals_eq[r] for r in idx["balance"]]) / dt
    # Solar each load got: share of spare solar in its slots (for the explanations).
    for key, p in placements.items():
        if p.feasible:
            p.solar_kwh = float(np.minimum(p.energy_kwh, np.maximum(solar - problem.served_fixed_kw, 0.0) * dt).sum())
    return Decoded(placements, battery, thermal, marginal, fractional)
