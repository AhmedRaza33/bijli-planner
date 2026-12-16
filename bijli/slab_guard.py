"""Slab guard: the least uncomfortable way back under a slab limit.

Slab-billed homes pay one rate on every unit, so a month that ends a few
units above a limit (U*) can cost far more than those units. The guard
lists saving actions k, each saving u_k units a month at a comfort cost
phi_k, and picks the set that saves at least V = U - U* units with the
least total comfort cost. That is a covering knapsack problem, solved by
dynamic programming over (actions considered, units still to save):

    f(0, 0) = 0,  f(0, v) = inf for v > 0
    f(k, v) = min( f(k-1, v),  phi_k + f(k-1, max(0, v - u_k)) )

The answer is f(K, V), in O(K V) time and space. Picking actions by the
best comfort-per-unit ratio is not optimal (see GREEDY_COUNTEREXAMPLE).

Comfort costs are points a household can change; a point is valued at
COMFORT_POINT_RS rupees a month (assumption S2). If even the cheapest set
costs more comfort than the bill saves, the guard reports the cliff instead.
"""

from __future__ import annotations

import calendar
import itertools
import math
from dataclasses import dataclass, field, replace

from .models.household import Household
from .models.load import LoadModel
from .tariffs.bill import BillSettings, MonthlyUsage, compute_bill, slab_cliff
from .tariffs.repository import TariffVersion

AC_SAVING_PER_DEGREE = 0.06  # assumption S1: about 6% of AC energy per 1 C higher (BEE India's advice; unverified here)
COMFORT_POINT_RS = 100.0  # assumption S2: what one comfort point is worth to a household, Rs a month
WEEKS_PER_MONTH = 52 / 12


@dataclass(frozen=True)
class SavingAction:
    key: str
    title: str
    units: int  # whole units saved over the month (rounded down, so the saving is at least this)
    comfort: float  # comfort points: how much it bothers the household
    detail: str


@dataclass
class CoverResult:
    chosen: list[int]  # indexes into the action list
    comfort: float
    units: int
    cells: int  # table cells the DP filled (0 for other methods)


def cover_dp(units: list[int], comfort: list[float], need: int) -> CoverResult | None:
    """Least total comfort with total units >= need: the covering knapsack DP. None if no set covers it."""
    if need <= 0:
        return CoverResult([], 0.0, 0, 1)
    K = len(units)
    f = [[math.inf] * (need + 1) for _ in range(K + 1)]
    f[0][0] = 0.0
    for k in range(1, K + 1):
        u, phi = units[k - 1], comfort[k - 1]
        prev, row = f[k - 1], f[k]
        for v in range(need + 1):
            take = phi + prev[max(0, v - u)]
            row[v] = prev[v] if prev[v] <= take else take
    if math.isinf(f[K][need]):
        return None
    chosen, v = [], need
    for k in range(K, 0, -1):
        if f[k][v] != f[k - 1][v]:  # this action was taken
            chosen.append(k - 1)
            v = max(0, v - units[k - 1])
    chosen.reverse()
    return CoverResult(chosen, f[K][need], sum(units[i] for i in chosen), (K + 1) * (need + 1))


def cover_greedy(units: list[int], comfort: list[float], need: int) -> CoverResult | None:
    """Best comfort-per-unit first until the gap is covered: fast, but not always the least comfort."""
    order = sorted(range(len(units)), key=lambda i: (comfort[i] / units[i] if units[i] > 0 else math.inf, -units[i]))
    chosen, total = [], 0
    for i in order:
        if total >= need:
            break
        if units[i] > 0:
            chosen.append(i)
            total += units[i]
    if total < need:
        return None
    return CoverResult(sorted(chosen), sum(comfort[i] for i in chosen), total, 0)


def cover_brute_force(units: list[int], comfort: list[float], need: int) -> CoverResult | None:
    """Every subset, O(2^K K): the check for the DP on small cases."""
    best = None
    for r in range(len(units) + 1):
        for subset in itertools.combinations(range(len(units)), r):
            if sum(units[i] for i in subset) < need:
                continue
            cost = sum(comfort[i] for i in subset)
            if best is None or cost < best.comfort - 1e-12:
                best = CoverResult(list(subset), cost, sum(units[i] for i in subset), 0)
    return best


# Ratio greedy picks A first (best ratio), then still needs 1 unit and adds B: 15 points.
# The DP takes B and C: 12 points.
GREEDY_COUNTEREXAMPLE = {"units": [9, 5, 5], "comfort": [9.0, 6.0, 6.0], "need": 10, "greedy": 15.0, "optimal": 12.0}


@dataclass
class GuardResult:
    units: int  # the month's predicted billed units
    limit: int  # the slab limit just below
    need: int  # units to save
    bill_now: float
    bill_after: float
    saving_rs: float  # payable bill saved by stepping under the limit
    actions: list[SavingAction]
    chosen: list[SavingAction]
    comfort: float
    comfort_rs: float
    worth_it: bool
    greedy_comfort: float | None
    cells: int
    message: str
    point_rs: float = COMFORT_POINT_RS
    assumptions: list[str] = field(default_factory=list)


def _lower_first(name: str) -> str:
    """'Washing machine (semi-automatic)' -> 'washing machine (semi-automatic)'; keeps 'LED TV'."""
    first = name.split(" ")[0]
    return name if first.isupper() and len(first) > 1 else name[:1].lower() + name[1:]


def _monthly_kwh(load: LoadModel, key: str, days: int) -> float:
    return float(load.fixed_by_appliance[key].sum() * load.slot_hours) * days


def saving_actions(home: Household, load: LoadModel, month: int, days: int) -> list[SavingAction]:
    """Ways to use fewer units this month, with how much each bothers the household (comfort points)."""
    actions: list[SavingAction] = []
    for a in home.appliances:
        if a.quantity <= 0 or a.days_per_week <= 0 or a.hours(month) <= 0:
            continue
        kw = a.quantity * a.power_w / 1000
        share = a.days_per_week / 7
        is_ac = (a.role == "comfort" and (a.type_id or "").startswith("ac_")) or "AC" in a.name.split()
        if is_ac and a.key in load.fixed_by_appliance:
            ac_kwh = _monthly_kwh(load, a.key, days)
            for step, points in ((1, 3.0), (2, 5.0)):
                units = int(AC_SAVING_PER_DEGREE * ac_kwh)
                if units >= 1:
                    actions.append(
                        SavingAction(
                            f"{a.key}:+{step}C",
                            f"Set the {a.name} {'1 C' if step == 1 else 'another 1 C'} warmer",
                            units,
                            points,
                            f"About {AC_SAVING_PER_DEGREE:.0%} of its {ac_kwh:,.0f} units a month.",
                        )
                    )
            continue
        type_id = a.type_id or ""
        hourly = None
        if type_id.startswith("fan"):
            hourly = ("Run the fans 1 hour less a day", 2.0)
        elif type_id == "led_bulb":
            hourly = ("Switch off lights in empty rooms, 1 hour less a day", 1.0)
        elif type_id in ("led_tv", "laptop"):
            hourly = (f"1 hour less a day on the {_lower_first(a.name)}", 1.0)
        elif type_id == "geyser_electric":
            units = int(kw * 0.5 * share * days)
            if units >= 1:
                actions.append(SavingAction(f"{a.key}:-30min", f"Heat water 30 minutes less a day ({a.name})", units, 2.0, "Shorter showers or a lower thermostat."))
            continue
        elif type_id in ("iron", "washing_machine") and a.days_per_week >= 2:
            points = 1.0 if type_id == "iron" else 2.0
            units = int(kw * a.hours(month) * WEEKS_PER_MONTH)
            if units >= 1:
                actions.append(
                    SavingAction(f"{a.key}:-1day", f"Use the {_lower_first(a.name)} one day a week less", units, points, "Batch the work into fewer days.")
                )
            continue
        if hourly is not None and a.hours(month) >= 1:
            units = int(kw * 1.0 * share * days)
            if units >= 1:
                actions.append(SavingAction(f"{a.key}:-1h", hourly[0], units, hourly[1], f"{a.quantity} x {a.power_w:g} W for 1 hour a day."))
    return actions


def slab_guard(
    home: Household,
    load: LoadModel,
    usage: MonthlyUsage,
    settings: BillSettings,
    tariff: TariffVersion,
    point_rs: float = COMFORT_POINT_RS,
    max_gap: int = 50,
) -> GuardResult | None:
    """For a slab-billed month just above a limit: the least uncomfortable way back under it, or the cliff."""
    cliff = slab_cliff(usage, settings, tariff, max_gap=max_gap)
    if cliff is None:
        return None
    days = calendar.monthrange(usage.year, usage.month)[1]
    actions = saving_actions(home, load, usage.month, days)
    need = int(cliff["units_over"])
    units = [x.units for x in actions]
    comfort = [x.comfort for x in actions]
    best = cover_dp(units, comfort, need)
    greedy = cover_greedy(units, comfort, need)
    bill_now = compute_bill(usage, settings, tariff).payable
    assumptions = [
        f"S1: each 1 C higher on an AC saves about {AC_SAVING_PER_DEGREE:.0%} of its energy.",
        f"S2: a comfort point is worth Rs {point_rs:,.0f} a month to the household (change it in the settings).",
    ]
    if best is None:
        total = sum(units)
        return GuardResult(
            cliff["units"], cliff["limit"], need, bill_now, bill_now, 0.0, actions, [], 0.0, 0.0, False, None, 0,
            f"The month is {need} units above the {cliff['limit']}-unit limit, and every listed action together saves only "
            f"{total} units. Expect the higher slab: about Rs {cliff['saving_rs']:,.0f} more than at {cliff['limit']} units.",
            point_rs, assumptions,
        )
    after = replace(usage, import_kwh=max(usage.import_kwh - best.units, 0.0))
    bill_after = compute_bill(after, settings, tariff).payable
    saving = bill_now - bill_after
    comfort_rs = best.comfort * point_rs
    chosen = [actions[i] for i in best.chosen]
    worth = saving > comfort_rs
    if worth:
        message = (
            f"The month is heading for {cliff['units']} units, {need} over the {cliff['limit']}-unit slab limit. "
            f"{'This change saves' if len(chosen) == 1 else f'These {len(chosen)} changes save'} about {best.units} units and Rs {saving:,.0f} on the bill, "
            f"for {best.comfort:g} comfort points (worth Rs {comfort_rs:,.0f} at Rs {point_rs:,.0f} a point)."
        )
    else:
        message = (
            f"The month is heading for {cliff['units']} units, {need} over the {cliff['limit']}-unit slab limit. "
            f"Stepping back under it would save Rs {saving:,.0f}, but the least uncomfortable way costs "
            f"{best.comfort:g} comfort points (Rs {comfort_rs:,.0f}), so the plan doesn't ask for it."
        )
    return GuardResult(
        cliff["units"], cliff["limit"], need, bill_now, bill_after, saving, actions, chosen, best.comfort, comfort_rs, worth,
        greedy.comfort if greedy else None, best.cells, message, point_rs, assumptions,
    )
