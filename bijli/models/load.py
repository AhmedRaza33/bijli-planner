"""Load model: appliances x hours, as kW in each slot of the day.

Essential and comfort appliances form the fixed load, which the optimizer
never moves (comfort appliances become adjustable in Phase 3). Flexible
appliances become FlexibleLoad objects with their allowed window. All
values describe an average day of the month, so an appliance used 3 days a
week counts as 3/7 of a run each day.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..optimize.problem import EPS, FlexibleLoad
from .household import Appliance, Household


def occupancy(start_hour: float, hours: float, slots: int = 24, slot_hours: float = 1.0) -> np.ndarray:
    """Share of each slot a run occupies, from start_hour, wrapping past midnight."""
    occ = np.zeros(slots)
    remaining = min(hours, slots * slot_hours)
    t = int(round(start_hour / slot_hours)) % slots
    while remaining > EPS:
        share = min(remaining / slot_hours, 1.0)
        occ[t] += share
        remaining -= share * slot_hours
        t = (t + 1) % slots
    return occ


def scaled_run(appliance: Appliance, month: int, k: float, max_hours: float) -> tuple[float, float]:
    """Total power (kW) and running hours after scaling usage by k.

    Calibration scales hours. An appliance already on for all the hours it
    has (a fridge on all day) keeps running and draws more or less power
    instead, as does one that would need more hours than it has.
    """
    power = appliance.quantity * appliance.power_w / 1000
    hours = appliance.hours(month) * k
    if appliance.hours(month) >= max_hours - EPS or hours > max_hours:
        power *= hours / max_hours
        hours = max_hours
    return power, hours


@dataclass
class LoadModel:
    month: int
    k: float
    slot_hours: float
    fixed_kw: np.ndarray  # essential and comfort load in each slot
    fixed_by_role: dict[str, np.ndarray]
    fixed_by_appliance: dict[str, np.ndarray]
    flexible: list[FlexibleLoad]
    baseline: dict[str, np.ndarray]  # kWh per slot of each flexible load at its usual time
    names: dict[str, str]
    backed_kw: np.ndarray | None = None  # fixed load on the backed-up circuit

    def __post_init__(self):
        if self.backed_kw is None:
            self.backed_kw = np.zeros(len(self.fixed_kw))

    @property
    def fixed_kwh(self) -> float:
        return float(self.fixed_kw.sum() * self.slot_hours)

    @property
    def flexible_kwh(self) -> float:
        return float(sum(e.sum() for e in self.baseline.values()))

    @property
    def daily_kwh(self) -> float:
        return self.fixed_kwh + self.flexible_kwh


def build_load(home: Household, month: int, k: float = 1.0, slot_hours: float = 1.0) -> LoadModel:
    slots = int(round(24 / slot_hours))
    fixed = np.zeros(slots)
    backed = np.zeros(slots)
    by_role = {"essential": np.zeros(slots), "comfort": np.zeros(slots)}
    by_appliance: dict[str, np.ndarray] = {}
    flexible: list[FlexibleLoad] = []
    baseline: dict[str, np.ndarray] = {}
    names: dict[str, str] = {}
    for a in home.appliances:
        if a.quantity <= 0 or a.days_per_week <= 0 or a.hours(month) <= 0:
            continue
        share = a.days_per_week / 7
        names[a.key] = a.name
        if a.is_flexible:
            if a.run == "one_go":
                # A wash or ironing session keeps its length; calibration changes how often it runs.
                power, hours = a.quantity * a.power_w / 1000, a.hours(month)
                average_power, run_share = power * share * k, min(share * k, 1.0)
            else:
                power, hours = scaled_run(a, month, k, max_hours=a.window_end - a.window_start)
                average_power, run_share = power * share, share
            load = FlexibleLoad(
                key=a.key,
                name=a.name,
                kind=a.run,
                power_kw=average_power,
                hours=hours,
                window=(int(round(a.window_start / slot_hours)), int(round(a.window_end / slot_hours))),
                preferred_start=int(round(a.usual_start / slot_hours)),
                run_share=run_share,
                on_backup=a.on_backup,
                min_run_minutes=a.min_run_minutes if a.run == "pausable" else 0.0,
            )
            flexible.append(load)
            baseline[a.key] = occupancy(a.usual_start, hours, slots, slot_hours) * load.power_kw * slot_hours
        else:
            power, hours = scaled_run(a, month, k, max_hours=24)
            kw = occupancy(a.usual_start, hours, slots, slot_hours) * power * share
            fixed += kw
            if a.on_backup:
                backed += kw
            by_role["comfort" if a.role == "comfort" else "essential"] += kw
            by_appliance[a.key] = kw
    return LoadModel(month, k, slot_hours, fixed, by_role, by_appliance, flexible, baseline, names, backed)
