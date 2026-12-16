"""Greedy scheduler for the MVP: cheapest slots first, plus a sliding window.

Pausable loads (water motor, geyser) take the cheapest energy in their
window first. A slot offers two pieces: the solar surplus, worth only the
export credit it would have earned, and grid energy at the slot's import
price. Sorting the pieces with merge sort and filling the cheapest first is
optimal for one pausable load (exchange argument in the design doc).

One-go loads (washing machine, iron) must run without a break, so the
cheapest pieces may not be next to each other. A sliding window over prefix
sums finds the cheapest start in O(T).

Loads are placed one at a time, each using what the earlier ones left. That
is not optimal in general: the design doc and the tests give
counterexamples, and the MILP finds the true optimum.

The greedy keeps flexible loads out of load-shedding hours, treats ACs at
their usual pattern, and leaves the battery to a separate step (a rule or
the battery DP), so it is fast but blind to how loads and battery interact.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace

import numpy as np

from .problem import EPS, DayProblem, FlexibleLoad, Placement, Schedule
from .segment_tree import SegmentTree
from .sorting import merge_sort


class GridState:
    """Load placed so far in each slot, what is left of the solar surplus, and headroom under the limit.

    The headroom of slot t is limit + solar_t - load_t (kW): how much more
    load the slot can take before imports pass the limit. A segment tree
    holds it, so checking a whole run is one range-min query.
    """

    def __init__(self, problem: DayProblem):
        self.problem = problem
        self.dt = problem.slot_hours
        self.solar = problem.available_solar
        self.load_kw = (problem.served_fixed_kw + problem.thermal_habit_kw).astype(float).copy()
        self.blocked = ~problem.on  # no flexible load runs during load-shedding in the greedy
        cap = math.inf if problem.import_limit_kw is None else problem.import_limit_kw
        self.headroom = SegmentTree(
            [-math.inf if self.blocked[t] else cap + self.solar[t] - self.load_kw[t] for t in range(problem.T)]
        )

    def surplus_kwh(self, t: int) -> float:
        return max(self.solar[t] - self.load_kw[t], 0.0) * self.dt

    def import_kw(self, t: int) -> float:
        return max(self.load_kw[t] - self.solar[t], 0.0)

    def headroom_kwh(self, t: int) -> float:
        """Extra grid energy the slot can take before imports hit the limit."""
        if self.blocked[t]:
            return 0.0
        limit = self.problem.import_limit_kw
        if limit is None:
            return math.inf
        return max(limit - self.import_kw(t), 0.0) * self.dt

    def split(self, t: int, kwh: float) -> tuple[float, float]:
        """kWh that would come from solar surplus and from the grid."""
        from_solar = min(kwh, self.surplus_kwh(t))
        return from_solar, kwh - from_solar

    def cost(self, t: int, kwh: float) -> float:
        """Money cost of adding kwh to slot t; infinite if it breaks the import limit or the grid is off."""
        if self.blocked[t]:
            return math.inf
        from_solar, from_grid = self.split(t, kwh)
        if from_grid > self.headroom_kwh(t) + EPS:
            return math.inf
        return self.problem.surplus_value * from_solar + self.problem.import_price[t] * from_grid

    def fits(self, first: int, last: int, kwh_each: float) -> bool:
        """Can every slot in [first, last] take kwh_each more? One O(log T) query."""
        return self.headroom.min(first, last) >= (kwh_each - EPS) / self.dt

    def add(self, energy_kwh: np.ndarray) -> None:
        self.load_kw += energy_kwh / self.dt
        # One range update per run of equal values: a one-go load is one or two updates.
        t, T = 0, len(energy_kwh)
        while t < T:
            if energy_kwh[t] <= 0:
                t += 1
                continue
            end = t
            while end + 1 < T and abs(energy_kwh[end + 1] - energy_kwh[t]) <= 1e-12:
                end += 1
            self.headroom.add(t, end, -energy_kwh[t] / self.dt)
            t = end + 1


@dataclass
class Piece:
    price: float  # Rs/kWh including the shift penalty
    shift: float  # hours from the usual time
    slot: int
    amount: float  # kWh available
    solar: bool


def place_pausable(load: FlexibleLoad, state: GridState) -> Placement:
    """Cheapest energy first, within the window: O(T log T)."""
    problem, dt = state.problem, state.dt
    per_slot = load.power_kw * dt
    pieces: list[Piece] = []
    for t in range(*load.window):
        if state.blocked[t]:
            continue  # no grid power: a hybrid's solar is kept for the backed-up circuits
        shift = load.shift_hours(t, dt)
        penalty = problem.shift_penalty * shift
        solar = min(state.surplus_kwh(t), per_slot)
        grid = min(per_slot - solar, state.headroom_kwh(t))
        if solar > EPS:
            pieces.append(Piece(problem.surplus_value + penalty, shift, t, solar, True))
        if grid > EPS:
            pieces.append(Piece(problem.import_price[t] + penalty, shift, t, grid, False))
    # Ties go to the slot nearest the usual time, then the earlier slot, then solar.
    order = merge_sort(pieces, key=lambda p: (round(p.price, 9), p.shift, p.slot, not p.solar))
    energy = np.zeros(problem.T)
    need, solar_used = load.energy_kwh, 0.0
    for piece in order:
        if need <= EPS:
            break
        take = min(piece.amount, need)
        energy[piece.slot] += take
        need -= take
        if piece.solar:
            solar_used += take
    if need > 1e-6:
        return Placement(load.key, np.zeros(problem.T), feasible=False, note=_no_room(problem, "its window can't supply enough energy"))
    return Placement(load.key, energy, solar_kwh=solar_used)


def _no_room(problem: DayProblem, what: str) -> str:
    limits = []
    if problem.import_limit_kw is not None:
        limits.append("under the import limit")
    if problem.has_outages:
        limits.append("outside load-shedding")
    return f"{what} {' and '.join(limits)}" if limits else what


def place_one_go(load: FlexibleLoad, state: GridState) -> Placement:
    """Cheapest uninterrupted run: a sliding window over prefix sums for the cost, O(T),
    and the segment tree for the limit, O(log T) per start."""
    problem, dt = state.problem, state.dt
    profile = load.run_profile(dt)
    n = len(profile)
    full_kwh, last_kwh = profile[0], profile[-1]
    T = problem.T
    # Cost of each slot holding a full chunk of the run, or its last (maybe partial) chunk.
    full = [state.cost(t, full_kwh) for t in range(T)]
    last = [state.cost(t, last_kwh) for t in range(T)]
    prefix = [0.0]  # prefix sums of finite costs; starts that hit a blocked slot are skipped below
    for c in full:
        prefix.append(prefix[-1] + (0.0 if math.isinf(c) else c))
    best: tuple[float, float, int] | None = None
    start_lo, start_hi = load.window[0], load.window[1] - n
    for s in range(start_lo, start_hi + 1):
        body_end = s + n - 1  # slots s .. s+n-2 hold full chunks
        if n > 1 and not state.fits(s, body_end - 1, full_kwh):
            continue
        if not state.fits(body_end, body_end, last_kwh) or math.isinf(last[body_end]):
            continue
        money = prefix[body_end] - prefix[s] + last[body_end]
        shift = abs(s - load.preferred_start) * dt
        key = (round(money + problem.shift_penalty * load.energy_kwh * shift, 9), shift, s)
        if best is None or key < best:
            best = key
    if best is None:
        return Placement(load.key, np.zeros(T), feasible=False, note=_no_room(problem, "no start time in its window fits"))
    s = best[2]
    energy = np.zeros(T)
    energy[s : s + n] = profile
    solar_used = sum(state.split(s + k, profile[k])[0] for k in range(n))
    return Placement(load.key, energy, solar_kwh=solar_used)


def min_run_ok(load: FlexibleLoad, energy: np.ndarray, slot_hours: float) -> bool:
    """Every slot it runs in holds at least its minimum share, and runs last enough slots in a row."""
    used = np.flatnonzero(energy > 1e-7)
    if load.min_run_minutes <= 0 or not len(used):
        return True
    least = load.min_on_share(slot_hours) * load.power_kw * slot_hours
    if (energy[used] < least - 1e-6).any():
        return False
    k = load.min_on_slots(slot_hours)
    runs = np.split(used, np.flatnonzero(np.diff(used) > 1) + 1)
    return k <= 1 or all(len(run) >= k for run in runs)


def place_min_run(load: FlexibleLoad, state: GridState) -> Placement:
    """A pausable load with a minimum run time.

    The cheapest-energy-first fill is kept if every run it makes is long
    enough. Otherwise the load runs once, evenly over the fewest slots, at
    the cheapest start (the one-go sliding window): always valid, though it
    may cost more than the best split, which only the exact methods find.
    """
    first = place_pausable(load, state)
    if not first.feasible or min_run_ok(load, first.energy_kwh, state.dt):
        return first
    n = load.run_slots(state.dt)
    even = replace(load, kind="one_go", power_kw=load.energy_kwh / (n * state.dt), hours=n * state.dt, min_run_minutes=0.0)
    return place_one_go(even, state)


def placement_order(loads: list[FlexibleLoad], order: str = "largest_first") -> list[FlexibleLoad]:
    """One-go loads first (they need an unbroken block), each group largest energy first."""
    if order == "input":
        return list(loads)
    return merge_sort(loads, key=lambda load: (load.kind != "one_go", -load.energy_kwh))


def solve_greedy(problem: DayProblem, order: str = "largest_first") -> Schedule:
    state = GridState(problem)
    placements: dict[str, Placement] = {}
    for load in placement_order(problem.flexible, order):
        place = place_one_go if load.kind == "one_go" else place_min_run if load.min_run_minutes > 0 else place_pausable
        placement = place(load, state)
        placements[load.key] = placement
        if placement.feasible:
            state.add(placement.energy_kwh)
    return Schedule(method="greedy", placements=placements)
