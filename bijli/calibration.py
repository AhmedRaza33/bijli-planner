"""Calibration: scale appliance usage so the estimate matches the bills.

Bill units are the only measured data most homes have. For each season the
app finds the factor k at which the appliance estimate imports as many units
as the bills show, and scales usage hours by k. Imports rise with k, so k is
found by bisection. If k falls outside 0.5-1.5 the estimate is probably
missing an appliance or has wrong hours, so the app asks instead of scaling.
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


@dataclass
class SeasonCalibration:
    season: str
    bill_months: list[tuple[int, int]] = field(default_factory=list)
    billed_units: float = 0.0
    estimated_units: float = 0.0  # with usage as entered (k = 1)
    days: int = 0
    k: float = 1.0
    applied: bool = False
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
    if K_RANGE[0] <= result.k <= K_RANGE[1]:
        result.applied = True
        result.message = (
            f"Your {season} bills show {billed:.1f} units a day and the appliance list gives {est:.1f}. "
            f"Usage hours are scaled by {result.k:.2f} to match."
        )
    else:
        result.message = (
            f"The appliance list gives {est:.1f} units a day but your {season} bills show {billed:.1f}. "
            f"That gap (factor {result.k:.2f}) is too large to scale away: check for a missing appliance or wrong hours."
        )
    return result


def calibrate(home: Household) -> dict[str, SeasonCalibration]:
    return {season: calibrate_season(home, season) for season in ("summer", "winter")}


def k_for_month(calibration: dict[str, SeasonCalibration], month: int) -> tuple[float, str]:
    season = calibration.get(season_of(month))
    if season is None:
        return 1.0, "Calibration is off: usage as entered."
    if season.applied:
        return season.k, f"Usage scaled by {season.k:.2f} to match your {season.season} bills."
    return 1.0, season.message
