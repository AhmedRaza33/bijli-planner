"""End to end: a household and a month in; a day plan and two bills out.

1. Pick the tariff version in force for the month.
2. Calibrate usage to the bills and build the load for each slot.
3. Build the solar curve for the chosen weather, each slot's price, the
   load-shedding hours, the battery, and the AC room models.
4. Solve the day (MILP by default), and price current habits and the plan
   for the month. Days with and without load-shedding are weighted by how
   often load-shedding happens.
5. Explain each move, battery action and pre-cooling step in one sentence.

"Current habits" means flexible loads at their usual times (a run caught by
load-shedding waits for the power to return), ACs as usual, and the battery
on the inverter's default rule (assumption B4).
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field

import numpy as np

from .calibration import SeasonCalibration, calibrate, k_for_month
from .models.battery import battery_spec, resolved
from .models.household import Household, season_of
from .models.load import LoadModel, build_load
from .models.prices import PriceSignal, build_prices, hour_text, peak_fraction
from .models.solar import outdoor_c, solar_series
from .models.thermal import ac_thermal_loads
from .optimize import BatteryPlan, BatterySpec, DayFlows, DayProblem, Schedule, check_schedule, flows, objective_parts, solve
from .optimize.battery_rule import rule_battery
from .optimize.problem import FlexibleLoad
from .optimize.simulate import comfort_excess, reserve_shortfall, room_temperatures
from .slab_guard import GuardResult, slab_guard
from .tariffs.bill import Bill, BillSettings, MonthlyUsage, compute_bill, resolve_consumer_class, slab_cliff
from .tariffs.repository import TariffVersion, tariff_for

SLOT_HOURS = 1.0  # A13: one-hour slots by default; 15-minute slots on request
SLOT_CHOICES = (60, 30, 15)
DEFAULT_METHOD = "milp"


@dataclass
class ScheduleItem:
    key: str
    name: str
    kind: str
    usual_text: str
    planned_text: str
    moved: bool
    feasible: bool
    energy_kwh: float  # per run
    usual_cost_rs: float  # per run at the usual time, before adjustments and tax
    plan_cost_rs: float  # per run at the planned time
    saving_rs: float  # per run, before adjustments and tax
    solar_share: float  # share of the planned energy from solar surplus
    run_share: float  # share of days it runs
    reason: str
    first_slot: int | None


@dataclass
class ActionItem:
    """A battery or AC step in the plan."""

    kind: str  # "charge", "discharge", "reserve" or "precool"
    title: str
    when: str
    reason: str
    first_slot: int
    energy_kwh: float = 0.0


@dataclass
class DayCase:
    """One solved day (a weather and a load-shedding setting), with current habits on the same day."""

    problem: DayProblem
    schedule: Schedule
    planned: dict[str, np.ndarray]
    habit: dict[str, np.ndarray]
    habit_battery: BatteryPlan | None
    plan_flows: DayFlows
    habit_flows: DayFlows

    @property
    def parts_plan(self) -> dict[str, float]:
        return objective_parts(self.problem, self.planned, self.schedule.battery, self.schedule.thermal)

    @property
    def parts_habits(self) -> dict[str, float]:
        return objective_parts(self.problem, self.habit, self.habit_battery)


@dataclass
class DayPlan:
    home_name: str
    year: int
    month: int
    scenario: str
    method: str
    tariff: TariffVersion
    billing_class: str
    class_reason: str
    prices: PriceSignal
    calibration: dict[str, SeasonCalibration]
    k: float
    k_note: str
    load: LoadModel
    problem: DayProblem
    schedule: Schedule
    baseline_flows: DayFlows
    plan_flows: DayFlows
    items: list[ScheduleItem]
    settings: BillSettings
    usage_baseline: MonthlyUsage
    usage_plan: MonthlyUsage
    bill_baseline: Bill
    bill_plan: Bill
    plan_bill_range: tuple[float, float] | None  # net cost on a month of clear days and of hazy days
    slab_note: dict | None
    violations: list[str]
    warnings: list[str] = field(default_factory=list)
    slot_minutes: int = 60
    outage_day: bool = False  # the day shown has load-shedding
    outage_share: float = 0.0  # share of the month's days with load-shedding
    battery_info: dict | None = None
    baseline_battery: BatteryPlan | None = None
    actions: list[ActionItem] = field(default_factory=list)
    rooms: dict[str, dict] = field(default_factory=dict)  # per AC: name, outdoor, usual and planned indoor temperature
    parts_plan: dict[str, float] = field(default_factory=dict)  # what the optimizer minimizes, in Rs for the day
    parts_habits: dict[str, float] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    habit_energy: dict[str, np.ndarray] = field(default_factory=dict)  # flexible loads as usual on the day shown
    planned_energy: dict[str, np.ndarray] = field(default_factory=dict)
    guard: GuardResult | None = None  # slab-billed months just above a limit

    @property
    def objective_plan(self) -> float:
        return float(sum(self.parts_plan.values()))

    @property
    def objective_habits(self) -> float:
        return float(sum(self.parts_habits.values()))

    @property
    def days(self) -> int:
        return calendar.monthrange(self.year, self.month)[1]

    @property
    def daily_saving_rs(self) -> float:
        """Saving on the chosen day, before adjustments and tax."""
        return self.baseline_flows.cost_rs - self.plan_flows.cost_rs

    @property
    def monthly_saving_rs(self) -> float:
        """Saving on the month's estimated bill, after tax and export credit."""
        return self.bill_baseline.net_cost - self.bill_plan.net_cost

    @property
    def marginal_value(self) -> np.ndarray | None:
        """Rs per kWh of one more unit of load in each slot of the plan (LP duals)."""
        return self.schedule.marginal_value


def clock(hour: float) -> str:
    """Time of day rounded to 5 minutes: the plan is an estimate, not a stopwatch."""
    minutes = int(round(hour * 12)) * 5
    h, m = divmod(minutes, 60)
    return f"{h % 24:02d}:{m:02d}"


def duration_text(hours: float) -> str:
    minutes = max(5, int(round(hours * 12)) * 5)
    h, m = divmod(minutes, 60)
    if h and m:
        return f"{h} h {m} min"
    return f"{h} h" if h else f"{m} min"


def span_text(start_hour: float, hours: float) -> str:
    return f"{clock(start_hour)}-{clock(start_hour + hours)}"


def short_name(name: str) -> str:
    """'Water motor, 1 HP' -> 'water motor'; keeps acronyms such as 'AC'."""
    base = name.split(",")[0].split(" (")[0].strip()
    first = base.split(" ")[0]
    return base if first.isupper() and len(first) > 1 else base[:1].lower() + base[1:]


def blocks(mask: np.ndarray) -> list[tuple[int, int]]:
    """Runs of consecutive True slots, as (first, last)."""
    out: list[tuple[int, int]] = []
    for t in np.flatnonzero(mask):
        t = int(t)
        if out and t == out[-1][1] + 1:
            out[-1] = (out[-1][0], t)
        else:
            out.append((t, t))
    return out


def planned_text(load: FlexibleLoad, energy: np.ndarray, slot_hours: float) -> str:
    per_slot = load.power_kw * slot_hours
    used = energy > 1e-7
    if not used.any():
        return "not scheduled"
    parts = []
    for a, b in blocks(used):
        shares = [energy[t] / per_slot for t in range(a, b + 1)]
        hours = sum(shares) * slot_hours
        if all(s > 1 - 1e-6 for s in shares[:-1]):
            parts.append(span_text(a * slot_hours, hours))
        else:
            parts.append(f"{duration_text(hours)} between {clock(a * slot_hours)} and {clock((b + 1) * slot_hours)}")
    return " and ".join(parts)


def marginal(problem: DayProblem, others_kwh: np.ndarray, energy: np.ndarray) -> tuple[float, float]:
    """Cost of `energy` on top of the fixed load and the other flexible loads, and kWh met by solar.

    The battery is left out here: it is explained by its own actions.
    """
    dt = problem.slot_hours
    base_kw = problem.served_fixed_kw + problem.thermal_habit_kw + others_kwh / dt
    surplus = np.maximum(problem.available_solar - base_kw, 0.0) * dt
    from_solar = np.minimum(energy, surplus)
    from_grid = energy - from_solar
    cost = problem.surplus_value * from_solar.sum() + (problem.import_price * from_grid).sum()
    return float(cost), float(from_solar.sum())


def build_items(
    problem: DayProblem,
    load: LoadModel,
    schedule: Schedule,
    prices: PriceSignal,
    planned: dict[str, np.ndarray],
    habit: dict[str, np.ndarray] | None = None,
) -> list[ScheduleItem]:
    dt = problem.slot_hours
    habit = habit or load.baseline
    zeros = np.zeros(problem.T)
    total_base = sum(habit.values(), zeros)
    total_plan = sum(planned.values(), zeros)
    peak_text = f"{hour_text(prices.peak_window[0])}-{hour_text(prices.peak_window[1])}"
    items = []
    for fl in problem.flexible:
        placement = schedule.placements[fl.key]
        base_e, plan_e = habit[fl.key], planned[fl.key]
        base_cost, _ = marginal(problem, total_base - base_e, base_e)
        plan_cost, plan_solar = marginal(problem, total_plan - plan_e, plan_e)
        share = fl.run_share or 1.0
        saving = (base_cost - plan_cost) / share
        solar_share = plan_solar / fl.energy_kwh if fl.energy_kwh else 0.0
        usual = span_text(fl.preferred_start * dt, fl.hours)
        name = short_name(fl.name)
        per = "a day" if share > 0.999 else "each time it runs"
        moved = placement.feasible and not np.allclose(plan_e, load.baseline[fl.key], atol=1e-6)
        when = planned_text(fl, plan_e, dt) if placement.feasible else usual
        allowed = f"{clock(fl.window[0] * dt)}-{clock(fl.window[1] * dt)}"
        base_usual = load.baseline[fl.key]
        # The usual time is a habit; the window is a requirement. They can disagree.
        usual_outside = float(base_usual[: fl.window[0]].sum() + base_usual[fl.window[1] :].sum()) > 1e-9
        usual_in_outage = float((base_usual * ~problem.can_run(fl)).sum()) > 1e-9
        off_grid = problem.on < 0.5
        on_battery = problem.battery is not None and fl.on_backup and float((base_usual * off_grid).sum()) > 1e-9
        less_on_battery = on_battery and float((plan_e * off_grid).sum()) < float((base_usual * off_grid).sum()) - 1e-6
        if not placement.feasible:
            limits = []
            if problem.import_limit_kw is not None:
                limits.append(f"under the {problem.import_limit_kw:g} kW import limit")
            if problem.has_outages:
                limits.append("outside load-shedding")
            reason = (
                f"The {name} can't run within {allowed} {' and '.join(limits) or ''}, so the plan keeps it at {usual}. "
                "Widen its window" + (" or raise the limit." if problem.import_limit_kw is not None else ".")
            ).replace("  ", " ")
        elif not moved:
            reason = f"Keep the {name} at {usual}: no cheaper time in its window."
        else:
            base_peak = float((prices.peak_fraction * base_e).sum())
            plan_peak = float((prices.peak_fraction * plan_e).sum())
            spread = float(problem.import_price.max() - problem.import_price.min()) > 1e-6
            if usual_in_outage:
                why = "Its usual time falls in load-shedding"
                why += ", and solar covers it" if solar_share >= 0.9 else ""
            elif less_on_battery:
                why = "That keeps it off the battery during load-shedding, saving charge and conversion losses"
            elif solar_share >= 0.9:
                why = "Solar covers it"
            elif solar_share >= 0.4:
                why = "Solar covers most of it"
            elif spread and prices.billing_class == "tou" and base_peak > 1e-6 and plan_peak < base_peak - 1e-6:
                why = f"That {'avoids' if plan_peak < 1e-6 else 'cuts its share of'} the peak hours ({peak_text})"
            elif saving >= 0.5:
                why = "Energy is cheaper then"
            elif usual_outside:
                why = f"That is the nearest time inside the hours you allowed ({allowed})"
            else:
                why = "It costs the same either way"
            money = f", saving about Rs {saving:,.0f} {per}" if saving >= 0.5 else ""
            reason = f"Run the {name} {when} instead of {usual}. {why}{money}."
            if usual_outside and "hours you allowed" not in why:
                reason += f" Its usual time is outside the hours you allowed ({allowed})."
        items.append(
            ScheduleItem(
                key=fl.key,
                name=fl.name,
                kind=fl.kind,
                usual_text=usual,
                planned_text=when,
                moved=moved,
                feasible=placement.feasible,
                energy_kwh=fl.energy_kwh / share,
                usual_cost_rs=base_cost / share,
                plan_cost_rs=plan_cost / share,
                saving_rs=saving,
                solar_share=solar_share,
                run_share=share,
                reason=reason,
                first_slot=placement.slots()[0] if placement.feasible and placement.slots() else None,
            )
        )
    return items


def battery_actions(case: DayCase, prices: PriceSignal) -> list[ActionItem]:
    """The battery's plan in plain words: when it charges and why, when it runs the backed-up circuit, what it keeps back."""
    problem, plan = case.problem, case.schedule.battery
    if plan is None or problem.battery is None:
        return []
    bat, dt, T = problem.battery, problem.slot_hours, problem.T
    load = case.plan_flows.load_kw
    spare = np.maximum(problem.available_solar - load, 0.0)
    off = problem.on < 0.5
    peak_text = f"{hour_text(prices.peak_window[0])}-{hour_text(prices.peak_window[1])}"
    discharges = [d for d in blocks(plan.discharge_kw > 0.01) if float(plan.discharge_kw[d[0] : d[1] + 1].sum() * dt) >= 0.05]
    actions: list[ActionItem] = []

    def window(a: int, b: int) -> str:
        return f"{clock(a * dt)}-{clock((b + 1) * dt)}"

    def next_use(after: int) -> tuple[int, int] | None:
        later = [d for d in discharges if d[0] > after]
        return later[0] if later else (discharges[0] if discharges else None)

    for a, b in blocks(plan.charge_kw > 0.01):
        kwh = float(plan.charge_kw[a : b + 1].sum() * dt)
        if kwh < 0.05:
            continue
        solar_kwh = float(np.minimum(plan.charge_kw, spare)[a : b + 1].sum() * dt)
        use = next_use(b)
        if use is None:
            purpose = ""
        elif off[use[0] : use[1] + 1].all():
            purpose = f" for the load-shedding at {clock(use[0] * dt)}"
        else:
            later_price = float(problem.import_price[use[0] : use[1] + 1].mean())
            purpose = f" to use at {window(*use)}, when grid power costs Rs {later_price:.2f} a unit"
        if solar_kwh >= 0.8 * kwh:
            if not problem.export_allowed:
                source = "spare solar that would otherwise go to waste"
            else:
                source = f"spare solar (exporting it would earn Rs {problem.surplus_value:.2f} a unit)"
        else:
            source = f"the grid at Rs {float(problem.import_price[a : b + 1].mean()):.2f} a unit"
        actions.append(ActionItem("charge", "Charge the battery", window(a, b), f"Store about {kwh:.1f} kWh from {source}{purpose}.", a, kwh))

    for a, b in discharges:
        kwh = float(plan.discharge_kw[a : b + 1].sum() * dt)
        if kwh < 0.05:
            continue
        if off[a : b + 1].all():
            reason = f"Load-shedding: the battery runs the backed-up circuit, about {kwh:.1f} kWh."
        else:
            price = float(problem.import_price[a : b + 1].mean())
            in_peak = prices.billing_class == "tou" and float(prices.peak_fraction[a : b + 1].mean()) > 0.5
            when_text = f" in the peak hours ({peak_text})" if in_peak else ""
            reason = (
                f"Grid power costs Rs {price:.2f} a unit{when_text}, more than the stored charge cost after losses"
                f"{' and wear' if bat.wear_rs_per_kwh > 0 else ''}. About {kwh:.1f} kWh in all."
            )
        actions.append(ActionItem("discharge", "Run the backed-up circuit from the battery", window(a, b), reason, a, kwh))

    for a, b in blocks(off):
        need = float(plan.discharge_kw[a : b + 1].sum() * dt)
        if need <= 0.01:
            continue
        level = float(plan.level_kwh[a])
        actions.append(
            ActionItem(
                "reserve",
                "Keep charge for load-shedding",
                f"by {clock(a * dt)}",
                f"Have the battery at least {level / bat.capacity_kwh:.0%} charged ({level:.1f} of {bat.capacity_kwh:g} kWh) by "
                f"{clock(a * dt)}: the backed-up circuit needs about {need:.1f} kWh until {clock((b + 1) * dt)}.",
                a,
                need,
            )
        )

    # Compare with the inverter's usual setting: cycling less is a plan too.
    usual = case.habit_battery
    if usual is not None:
        on = ~off
        usual_kwh = float((np.asarray(usual.discharge_kw) * on).sum() * dt)
        plan_kwh = float((np.asarray(plan.discharge_kw) * on).sum() * dt)
        if usual_kwh - plan_kwh >= 0.2:
            loss = f"about {1 - bat.round_trip:.0%} lost in conversion" + (f" plus Rs {bat.wear_rs_per_kwh:.1f} of wear a kWh" if bat.wear_rs_per_kwh > 0 else "")
            keep = ", so it keeps the battery for load-shedding" if problem.has_outages else ""
            if plan_kwh < 0.05:
                detail = f"the plan doesn't: at today's prices the {loss} outweighs any saving{keep}."
            else:
                detail = f"the plan uses {plan_kwh:.1f} kWh, only in hours when the saving beats the {loss}."
            actions.append(
                ActionItem(
                    "hold",
                    "Use the battery less than the inverter's usual setting",
                    "all day",
                    f"On its usual setting the inverter would run the house from the battery for about {usual_kwh:.1f} kWh "
                    f"while the grid is on; {detail}",
                    0,
                    usual_kwh - plan_kwh,
                )
            )
    return sorted(actions, key=lambda x: x.first_slot)


def ac_actions(case: DayCase, prices: PriceSignal) -> list[ActionItem]:
    """Pre-cooling steps: when the AC runs harder than usual, what that buys later, and what it saves."""
    problem = case.problem
    dt = problem.slot_hours
    actions = []
    for th in problem.thermal:
        plan = case.schedule.thermal.get(th.key)
        if plan is None:
            continue
        usual = np.where(problem.can_run(th), th.habit_kw, 0.0)
        extra = np.maximum(plan.power_kw - usual, 0.0)
        cut = np.maximum(usual - plan.power_kw, 0.0)
        cut_kwh = float(cut.sum() * dt)
        if cut_kwh < 0.05:
            continue
        # What pre-cooling alone is worth: today's cost with the planned AC against the usual AC, all else as planned.
        as_usual = dict(case.schedule.thermal)
        as_usual.pop(th.key)
        with_plan = flows(problem, case.planned, case.schedule.battery, case.schedule.thermal).cost_rs
        without = flows(problem, case.planned, case.schedule.battery, as_usual).cost_rs
        saving = without - with_plan
        if saving < 0.5:
            continue
        name = short_name(th.name)
        low = float(plan.indoor_c.min())
        harder = blocks(extra > 0.05)
        if not harder:
            continue
        spans = lambda bs: " and ".join(f"{clock(a * dt)}-{clock((b + 1) * dt)}" for a, b in bs)  # noqa: E731
        reason = (
            f"Run the {name} harder at {spans(harder)} to cool the room to about {low:.0f} C, so it can run "
            f"{cut_kwh:.1f} kWh less at {spans(blocks(cut > 0.05))}. That saves about Rs {saving:,.0f} today, and the room "
            "is never warmer than with your usual use."
        )
        actions.append(ActionItem("precool", f"Pre-cool with the {name}", spans(harder), reason, harder[0][0], float(extra.sum() * dt)))
    return actions


def bill_settings(home: Household, billing_class: str) -> BillSettings:
    return BillSettings(
        utility_group=home.utility_group,
        consumer_class=billing_class,
        sanctioned_load_kw=home.sanctioned_load_kw,
        phase=home.phase,
        export_mode=home.export_mode if home.pv_kwp > 0 else "none",
        filer=home.filer,
        fca_rs_per_kwh=home.fca_rs_per_kwh,
        electricity_duty_pct=home.electricity_duty_pct,
        ptv_fee_rs=home.ptv_fee_rs,
    )


def monthly_usage(day: DayFlows, peak_fraction: np.ndarray, year: int, month: int) -> MonthlyUsage:
    """A month of days like this one, as the meter would record it."""
    return mixed_usage([(1.0, day)], peak_fraction, year, month)


def mixed_usage(days: list[tuple[float, DayFlows]], peak_frac: np.ndarray, year: int, month: int) -> MonthlyUsage:
    """A month made of day types in the given shares, as the meter would record it."""
    n = calendar.monthrange(year, month)[1]
    total = {"import": 0.0, "export": 0.0, "peak_import": 0.0, "peak_export": 0.0}
    demand = 0.0
    for weight, day in days:
        if weight <= 0:
            continue
        dt = day.slot_hours
        total["import"] += weight * day.import_kwh * n
        total["export"] += weight * day.export_kwh * n
        total["peak_import"] += weight * float((day.import_kw * peak_frac).sum() * dt) * n
        total["peak_export"] += weight * float((day.export_kw * peak_frac).sum() * dt) * n
        demand = max(demand, day.max_import_kw)
    return MonthlyUsage(year, month, total["import"], total["export"], total["peak_import"], total["peak_export"], demand)


def usage_from_profile(
    load_kw: np.ndarray,
    solar: np.ndarray,
    peak_frac: np.ndarray,
    export_allowed: bool,
    slot_hours: float,
    year: int,
    month: int,
) -> MonthlyUsage:
    """A month of days with this load and solar, as the meter would record it."""
    days = calendar.monthrange(year, month)[1]
    imports = np.maximum(load_kw - solar, 0.0)
    exports = np.maximum(solar - load_kw, 0.0) if export_allowed else np.zeros_like(imports)
    scale = slot_hours * days
    return MonthlyUsage(
        year=year,
        month=month,
        import_kwh=float(imports.sum() * scale),
        export_kwh=float(exports.sum() * scale),
        peak_import_kwh=float((imports * peak_frac).sum() * scale),
        peak_export_kwh=float((exports * peak_frac).sum() * scale),
        max_demand_kw=float(imports.max()) if len(imports) else 0.0,
    )


def habit_energy(load: LoadModel, problem: DayProblem) -> dict[str, np.ndarray]:
    """Flexible loads at their usual times; a run caught by load-shedding waits for the power to return."""
    out = {}
    T, dt = problem.T, problem.slot_hours
    for fl in problem.flexible:
        energy = load.baseline[fl.key].copy()
        ok = problem.can_run(fl)
        if ok.all():
            out[fl.key] = energy
            continue
        cap, carry = fl.power_kw * dt, 0.0
        for step in range(2 * T):  # twice round the day, so a run cut late at night resumes in the morning
            t = step % T
            if not ok[t]:
                if step < T:
                    carry += energy[t]
                    energy[t] = 0.0
                continue
            if carry > 1e-12:
                add = min(carry, max(cap - energy[t], 0.0))
                energy[t] += add
                carry -= add
            elif step >= T:
                break
        out[fl.key] = energy
    return out


@dataclass
class DaySetup:
    """Everything about the month's days that doesn't depend on the weather."""

    home: Household
    load: LoadModel
    prices: PriceSignal
    battery: BatterySpec | None
    month: int
    slot_hours: float
    demand_rate: float
    demand_floor_kw: float
    _variants: dict = field(default_factory=dict)

    @property
    def T(self) -> int:
        return len(self.load.fixed_kw)

    def variant(self, outage: bool) -> dict:
        """Grid, AC room models and the fixed load the optimizer sees, with or without load-shedding."""
        if outage in self._variants:
            return self._variants[outage]
        home, load, T = self.home, self.load, self.T
        grid = home.grid_on(T, self.slot_hours) if outage else np.ones(T)
        can_run = {a.key: (np.ones(T, dtype=bool) if (a.on_backup and self.battery is not None) else grid > 0.5) for a in home.appliances}
        thermal, notes = ac_thermal_loads(home, load, self.month, self.slot_hours, can_run)
        idle = home.storage.idle_w / 1000 if home.storage is not None and self.battery is not None else 0.0
        fixed = load.fixed_kw.copy() + idle
        backed = load.backed_kw.copy() + idle
        for th in thermal:
            fixed -= load.fixed_by_appliance[th.key]
            if th.on_backup:
                backed -= load.fixed_by_appliance[th.key]
        self._variants[outage] = {
            "grid": grid,
            "thermal": thermal,
            "fixed": np.maximum(fixed, 0.0),
            "backed": np.maximum(backed, 0.0),
            "notes": notes,
        }
        return self._variants[outage]

    def problem(self, solar: np.ndarray, outage: bool) -> DayProblem:
        v = self.variant(outage)
        return DayProblem(
            slot_hours=self.slot_hours,
            solar_kw=solar,
            fixed_load_kw=v["fixed"],
            import_price=self.prices.import_price,
            export_credit=self.prices.export_credit,
            export_allowed=self.prices.export_allowed,
            flexible=self.load.flexible,
            import_limit_kw=self.home.import_limit_kw,
            battery=self.battery,
            grid_on=v["grid"] if outage else None,
            backed_kw=v["backed"] if self.battery is not None else None,
            demand_rate=self.demand_rate,
            demand_floor_kw=self.demand_floor_kw,
            thermal=v["thermal"],
        )


def run_case(setup: DaySetup, solar: np.ndarray, outage: bool, method: str) -> DayCase:
    problem = setup.problem(solar, outage)
    schedule = solve(problem, method)
    habit = habit_energy(setup.load, problem)
    planned = {k: (p.energy_kwh if p.feasible else habit[k]) for k, p in schedule.placements.items()}
    habit_battery = rule_battery(problem, habit)
    return DayCase(
        problem,
        schedule,
        planned,
        habit,
        habit_battery,
        flows(problem, planned, schedule.battery, schedule.thermal),
        flows(problem, habit, habit_battery),
    )


def make_problem(home: Household, load: LoadModel, prices: PriceSignal, solar: np.ndarray) -> DayProblem:
    """A day without load-shedding, battery or AC models (kept for scripts and tests from the MVP)."""
    return DayProblem(
        slot_hours=load.slot_hours,
        solar_kw=solar,
        fixed_load_kw=load.fixed_kw,
        import_price=prices.import_price,
        export_credit=prices.export_credit,
        export_allowed=prices.export_allowed,
        flexible=load.flexible,
        import_limit_kw=home.import_limit_kw,
    )


def planned_energy(load: LoadModel, schedule: Schedule) -> dict[str, np.ndarray]:
    """Planned kWh per slot; a load that could not be placed stays at its usual time."""
    return {k: (p.energy_kwh if p.feasible else load.baseline[k]) for k, p in schedule.placements.items()}


def plan_day(
    home: Household,
    year: int,
    month: int,
    scenario: str = "typical",
    method: str = DEFAULT_METHOD,
    use_calibration: bool = True,
    slot_minutes: int = 60,
    outage_day: bool = True,
    detail: bool = True,
    tariff: TariffVersion | None = None,
    calibration: dict[str, SeasonCalibration] | None = None,
) -> DayPlan:
    """Plan one typical day of the month. `tariff` and `calibration` override the defaults (for what-if comparisons)."""
    if slot_minutes not in SLOT_CHOICES:
        raise ValueError(f"Slots must be {', '.join(map(str, SLOT_CHOICES))} minutes long.")
    dt = slot_minutes / 60
    tariff = tariff or tariff_for(year, month)
    if calibration is None:
        calibration = calibrate(home) if use_calibration else {}
    k, k_note = k_for_month(calibration, month)
    load = build_load(home, month, k, dt)
    T = len(load.fixed_kw)
    recent_units = [int(round(b.units)) for b in home.recent_bills()]
    billing_class, class_reason = resolve_consumer_class(home.sanctioned_load_kw, home.consumer_class, recent_units, tariff)
    days = calendar.monthrange(year, month)[1]

    # A typical month at current habits sets the slab (or the net-metering balance), and so each slot's price.
    typical_solar = solar_series(home.city, month, home.pv_kwp, "typical", home.extra_loss_pct, dt)
    frac = peak_fraction(home.utility_group, month, T, dt)
    habits_kw = load.fixed_kw + sum(load.baseline.values(), np.zeros(T)) / dt
    exports = home.pv_kwp > 0 and home.export_mode in ("net_billing", "net_metering")
    habits = usage_from_profile(habits_kw, typical_solar, frac, exports, dt, year, month)
    prices = build_prices(home, tariff, month, billing_class, habits, T, dt)

    # TOU fixed charge: Rs/kW on the larger of half the sanctioned load and the month's peak demand.
    tou = prices.billing_class == "tou"
    setup = DaySetup(
        home=home,
        load=load,
        prices=prices,
        battery=battery_spec(home.storage),
        month=month,
        slot_hours=dt,
        demand_rate=tariff.tou_fixed_per_kw / days if tou else 0.0,
        demand_floor_kw=0.5 * home.sanctioned_load_kw if tou else 0.0,
    )
    share = home.outage_days_share
    weights = [(o, w) for o, w in ((True, share), (False, 1 - share)) if w > 1e-9]
    show_outage = share > 0 and (outage_day or share >= 1)
    cases: dict[tuple[str, bool], DayCase] = {}

    def case(weather: str, outage: bool) -> DayCase:
        if (weather, outage) not in cases:
            solar = typical_solar if weather == "typical" else solar_series(home.city, month, home.pv_kwp, weather, home.extra_loss_pct, dt)
            cases[(weather, outage)] = run_case(setup, solar, outage, method)
        return cases[(weather, outage)]

    shown = case(scenario, show_outage)
    month_cases = [(w, case("typical", o)) for o, w in weights]
    settings = bill_settings(home, billing_class)
    usage_baseline = mixed_usage([(w, c.habit_flows) for w, c in month_cases], frac, year, month)
    usage_plan = mixed_usage([(w, c.plan_flows) for w, c in month_cases], frac, year, month)
    bill_baseline = compute_bill(usage_baseline, settings, tariff)
    bill_plan = compute_bill(usage_plan, settings, tariff)

    plan_range = None
    if detail and home.pv_kwp > 0:
        costs = []
        for weather in ("clear", "bad"):
            usage = mixed_usage([(w, case(weather, o).plan_flows) for o, w in weights], frac, year, month)
            costs.append(compute_bill(usage, settings, tariff).net_cost)
        plan_range = (min(costs), max(costs))

    problem, schedule = shown.problem, shown.schedule
    items = build_items(problem, load, schedule, prices, shown.planned, shown.habit)
    actions = battery_actions(shown, prices) + ac_actions(shown, prices)
    actions.sort(key=lambda a: a.first_slot)
    warnings, notes = _warnings(home, month, calibration, items, shown, billing_class, setup)

    rooms = {}
    if problem.thermal:
        usual = room_temperatures(problem, None)
        planned_rooms = room_temperatures(problem, schedule.thermal)
        for th in problem.thermal:
            rooms[th.key] = {
                "name": th.name,
                "outdoor_c": outdoor_c(home.city, month, dt),
                "usual_c": usual[th.key],
                "plan_c": planned_rooms[th.key],
                "comfort_max_c": th.comfort_max_c,
                "usual_kw": np.where(problem.can_run(th), th.habit_kw, 0.0),
                "plan_kw": schedule.thermal[th.key].power_kw if th.key in schedule.thermal else np.where(problem.can_run(th), th.habit_kw, 0.0),
            }

    return DayPlan(
        home_name=home.name,
        year=year,
        month=month,
        scenario=scenario,
        method=method,
        tariff=tariff,
        billing_class=billing_class,
        class_reason=class_reason,
        prices=prices,
        calibration=calibration,
        k=k,
        k_note=k_note,
        load=load,
        problem=problem,
        schedule=schedule,
        baseline_flows=shown.habit_flows,
        plan_flows=shown.plan_flows,
        items=items,
        settings=settings,
        usage_baseline=usage_baseline,
        usage_plan=usage_plan,
        bill_baseline=bill_baseline,
        bill_plan=bill_plan,
        plan_bill_range=plan_range,
        slab_note=slab_cliff(usage_baseline, settings, tariff),
        violations=check_schedule(problem, schedule) if schedule.status != "relaxation" else [],
        warnings=warnings,
        slot_minutes=slot_minutes,
        outage_day=show_outage,
        outage_share=share,
        battery_info=resolved(home.storage) if setup.battery is not None else None,
        baseline_battery=shown.habit_battery,
        actions=actions,
        rooms=rooms,
        parts_plan=shown.parts_plan,
        parts_habits=shown.parts_habits,
        notes=notes,
        habit_energy=shown.habit,
        planned_energy=shown.planned,
        guard=slab_guard(home, load, usage_plan, settings, tariff, point_rs=home.comfort_point_rs),
    )


def _warnings(home, month, calibration, items, shown: DayCase, billing_class, setup: DaySetup) -> tuple[list[str], list[str]]:
    warnings: list[str] = []
    notes: list[str] = list(setup.variant(shown.problem.has_outages)["notes"])
    problem, schedule, dt = shown.problem, shown.schedule, shown.problem.slot_hours
    season = calibration.get(season_of(month))
    if season is not None and season.bill_months and season.match in ("high", "low"):
        warnings.append(season.message)
    unplaced = [i.name for i in items if not i.feasible]
    if unplaced:
        limits = " and ".join(
            x for x, on in (("the import limit", problem.import_limit_kw is not None), ("load-shedding", problem.has_outages)) if on
        )
        warnings.append(f"Couldn't fit around {limits or 'its window'}, so kept at the usual time: " + ", ".join(unplaced) + ".")
    if schedule.status == "relaxation":
        warnings.append(
            "This method solves the LP relaxation: one-go appliances may come out split across start times, so treat it as a "
            "lower bound on the cost, not a plan. Choose MILP for a plan you can follow."
        )
    elif schedule.status == "failed":
        warnings.append("The optimizer found no plan that meets every limit, so this is the greedy's best effort.")
    if home.pv_kwp > 0 and home.export_mode == "none":
        warnings.append("With zero export, surplus solar is wasted, so running loads in solar hours matters even more.")
    if billing_class != "tou" and home.pv_kwp <= 0 and setup.battery is None:
        warnings.append(
            "Your tariff charges the same at every hour and you have no solar, so moving loads can't lower the bill. "
            "Savings come from using fewer units, especially near a slab limit."
        )
    unserved = shown.plan_flows.unserved_kw
    if unserved.sum() * dt > 0.01:
        short = blocks(unserved > 1e-4)
        when = ", ".join(f"{clock(a * dt)}-{clock((b + 1) * dt)}" for a, b in short)
        warnings.append(
            f"The backup can't carry the backed-up circuit through all of the load-shedding: about "
            f"{unserved.sum() * dt:.1f} kWh short ({when}). Move fewer loads to backup or add battery capacity."
        )
    if setup.battery is not None:
        info = resolved(home.storage)
        if not info["price_known"]:
            notes.append(
                "Battery price not entered, so the plan counts no wear. Enter what the battery cost to weigh wear "
                "against savings (wear = price / (cycle life x usable kWh))."
            )
        if info["defaults_used"]:
            notes.append("Battery values from defaults: " + ", ".join(info["defaults_used"]) + ".")
        if reserve_shortfall(problem, schedule.battery) > 0.01:
            warnings.append("The battery dips below the reserve you set at times; charging can't keep up.")
    if problem.thermal and comfort_excess(problem, schedule.thermal) > 0.05:
        warnings.append("During load-shedding the AC can't run, so the room gets warmer than usual for a while.")
    return warnings, notes
