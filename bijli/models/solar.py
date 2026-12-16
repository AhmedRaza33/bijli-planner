"""Solar model: system size times the city's hourly PVGIS profile.

A 5 kW system never delivers 5 kW all day. The profile gives the average
output per installed kW for each month and hour (Pakistan time), already
net of 14% system losses and heat. Three weather scenarios scale the typical
day to the 10th and 90th percentile daily energy.
"""

from __future__ import annotations

import calendar
import csv
import json
from functools import lru_cache

import numpy as np

from ..tariffs.repository import DATA_DIR

SCENARIOS = {
    "typical": "Typical day",
    "bad": "Hazy day (1 in 10)",
    "clear": "Clear day (9 in 10)",
}
PVGIS_SETUP = "PVGIS 5.3, ERA5 2019-2023, 20 deg tilt facing south, 14% system losses"


@lru_cache(maxsize=None)
def _hourly() -> dict[tuple[str, int], np.ndarray]:
    table: dict[tuple[str, int], np.ndarray] = {}
    with open(DATA_DIR / "pvgis_hourly_profiles_pkt.csv", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            key = (row["city"], int(row["month"]))
            table.setdefault(key, np.zeros(24))[int(row["hour_pkt"])] = float(row["mean_kw_per_kwp"])
    return table


@lru_cache(maxsize=None)
def _daily() -> dict[tuple[str, int], dict[str, float]]:
    table = {}
    with open(DATA_DIR / "pvgis_daily_energy_summary.csv", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            table[(row["city"], int(row["month"]))] = {
                "mean": float(row["mean_kwh_per_kwp_day"]),
                "p10": float(row["p10"]),
                "p50": float(row["p50"]),
                "p90": float(row["p90"]),
                "share_11_to_15": float(row["share_11_to_15"]),
            }
    return table


@lru_cache(maxsize=None)
def locations() -> dict[str, dict]:
    raw = json.loads((DATA_DIR / "locations.json").read_text(encoding="utf-8"))
    return {loc["name"]: loc for loc in raw["locations"]}


def cities() -> list[str]:
    return list(locations())


def profile_kw_per_kwp(city: str, month: int) -> np.ndarray:
    """Average output in each hour of the month, per installed kW."""
    try:
        return _hourly()[(city, month)].copy()
    except KeyError:
        raise KeyError(f"No solar profile for {city} in month {month}.") from None


def daily_stats(city: str, month: int) -> dict[str, float]:
    """Daily energy per installed kW: mean, 10th, 50th and 90th percentile."""
    return dict(_daily()[(city, month)])


def scenario_factor(city: str, month: int, scenario: str) -> float:
    stats = daily_stats(city, month)
    if scenario == "typical" or stats["mean"] <= 0:
        return 1.0
    if scenario == "bad":
        return stats["p10"] / stats["mean"]
    if scenario == "clear":
        return stats["p90"] / stats["mean"]
    raise ValueError(f"Unknown weather scenario: {scenario}")


def solar_kw(city: str, month: int, kwp: float, scenario: str = "typical", extra_loss_pct: float = 0.0) -> np.ndarray:
    """Expected solar output in each hour of the day, in kW."""
    if kwp <= 0:
        return np.zeros(24)
    factor = scenario_factor(city, month, scenario) * (1 - extra_loss_pct / 100)
    return kwp * profile_kw_per_kwp(city, month) * factor


def to_slots(hourly: np.ndarray, slot_hours: float) -> np.ndarray:
    """Hourly averages repeated into shorter slots: each slot keeps its hour's average power, so energy is unchanged."""
    per_hour = int(round(1 / slot_hours))
    if per_hour < 1 or abs(per_hour * slot_hours - 1) > 1e-9:
        raise ValueError("Slots must divide an hour evenly (60, 30, 20 or 15 minutes).")
    return np.repeat(np.asarray(hourly, dtype=float), per_hour)


def solar_series(city: str, month: int, kwp: float, scenario: str = "typical", extra_loss_pct: float = 0.0, slot_hours: float = 1.0) -> np.ndarray:
    return to_slots(solar_kw(city, month, kwp, scenario, extra_loss_pct), slot_hours)


@lru_cache(maxsize=None)
def _temperatures() -> dict[tuple[str, int], np.ndarray]:
    out: dict[tuple[str, int], list[float]] = {}
    with open(DATA_DIR / "pvgis_tmy_temperature_pkt.csv", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            out.setdefault((row["city"], int(row["month"])), [0.0] * 24)[int(row["hour_pkt"])] = float(row["mean_t2m_c"])
    return {key: np.array(values) for key, values in out.items()}


TEMPERATURE_SOURCE = "PVGIS 5.3 typical meteorological year (ERA5, 2005-2023), 2 m air temperature averaged by month and hour (PKT)"


def outdoor_c(city: str, month: int, slot_hours: float = 1.0) -> np.ndarray:
    """Average outdoor temperature in each slot of a typical day of the month."""
    return to_slots(_temperatures()[(city, month)], slot_hours)


def monthly_kwh(city: str, month: int, kwp: float, extra_loss_pct: float = 0.0, year: int = 2026) -> float:
    """Expected solar energy over a whole month on typical days."""
    days = calendar.monthrange(year, month)[1]
    return float(solar_kw(city, month, kwp, "typical", extra_loss_pct).sum()) * days
