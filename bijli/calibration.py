"""Checking the appliance list against the bills.

The plan is made from the appliance list as the household enters it: that is
what they want to optimise, and for a home that already has solar the bill
shows only what the panels didn't cover. Bill units are kept as a reference.
For each season the app compares the units the list would take from the grid
(after solar) with what the bills show, and says whether the list is close.
It also finds the factor k at which the list would match the bills (imports
rise with k, so k is found by bisection), as a hint for how far off it is; k
is not applied.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field

import numpy as np

from .models.household import Household, season_of
from .models.load import build_load
from .models.solar import solar_kw

K_RANGE = (0.5, 1.5)
K_SEARCH = (0.05, 10.0)
CLOSE = 0.2  # a list within 20% of the bills counts as close


@dataclass
class SeasonCalibration:
    season: str
    bill_months: list[tuple[int, int]] = field(default_factory=list)
    billed_units: float = 0.0
    estimated_units: float = 0.0  # with usage as entered (k = 1)
    days: int = 0
    k: float = 1.0  # the factor that would make the list match the bills; not applied
    applied: bool = False  # kept for older callers: the list is never scaled now
    match: str = "none"  # close, high or low against the bills; none without bills
    message: str = ""

    @property
    def billed_per_day(self) -> float:
        return self.billed_units / self.days if self.days else 0.0

    @property
    def estimated_per_day(self) -> float:
        return self.estimated_units / self.days if self.days else 0.0


def estimated_import_units(home: Household, year: int, month: int, k: float) -> float:
    """Units the home would import in a month, with usage scaled by k."""
    load = build_load(home, month, k)
    flexible = sum(load.baseline.values(), np.zeros(24)) / load.slot_hours
    solar = solar_kw(home.city, month, home.pv_kwp, "typical", home.extra_loss_pct)
    imports = np.maximum(load.fixed_kw + flexible - solar, 0.0).sum() * load.slot_hours
    return float(imports) * calendar.monthrange(year, month)[1]


def calibrate_season(home: Household, season: str) -> SeasonCalibration:
    bills = [b for b in home.bills if season_of(b.month) == season and b.units > 0]
    result = SeasonCalibration(season)
    if not bills:
        result.message = f"No {season} bills entered, so {season} usage is used as entered."
        return result
    result.bill_months = [(b.year, b.month) for b in bills]
    result.billed_units = sum(b.units for b in bills)
    result.days = sum(calendar.monthrange(b.year, b.month)[1] for b in bills)

    def estimate(k: float) -> float:
        return sum(estimated_import_units(home, b.year, b.month, k) for b in bills)

    result.estimated_units = estimate(1.0)
    if result.estimated_units <= 0:
        result.message = f"The appliance list imports no {season} units, so it can't be matched to the bills. Add appliances."
        return result
    lo, hi = K_SEARCH
    if estimate(hi) < result.billed_units:
        result.k = hi
    elif estimate(lo) > result.billed_units:
        result.k = lo
    else:
        for _ in range(60):
            mid = (lo + hi) / 2
            if estimate(mid) < result.billed_units:
                lo = mid
            else:
                hi = mid
        result.k = (lo + hi) / 2
    est, billed = result.estimated_per_day, result.billed_per_day
    month_est, month_billed = est * 30, billed * 30
    after = " after solar" if home.pv_kwp > 0 else ""
    if abs(est - billed) <= CLOSE * billed:
        result.match = "close"
        result.message = (
            f"Your appliance list takes about {month_est:,.0f} units a month from the grid{after}, "
            f"close to the {month_billed:,.0f} on your {season} bills."
        )
    elif est > billed:
        result.match = "high"
        result.message = (
            f"Your appliance list takes about {month_est:,.0f} units a month from the grid{after}, more than the "
            f"{month_billed:,.0f} on your {season} bills. Check the hours you entered: some may be too long for {season}."
        )
    else:
        result.match = "low"
        result.message = (
            f"Your appliance list takes about {month_est:,.0f} units a month from the grid{after}, fewer than the "
            f"{month_billed:,.0f} on your {season} bills. An appliance may be missing, or some hours too short."
        )
    return result


def calibrate(home: Household) -> dict[str, SeasonCalibration]:
    return {season: calibrate_season(home, season) for season in ("summer", "winter")}


def k_for_month(calibration: dict[str, SeasonCalibration], month: int) -> tuple[float, str]:
    """Usage is always planned as entered; the note says how the list compares with the bills."""
    season = calibration.get(season_of(month))
    if season is None or not season.bill_months:
        return 1.0, "Usage as entered."
    return 1.0, season.message
