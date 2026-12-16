"""Versioned tariff data.

Every rate the app uses lives in a JSON file under ``bijli/data``. A tariff
version records its source SRO and the dates it covers, so a new NEPRA
notification means a new data file, never a code change.
"""

from __future__ import annotations

import calendar
import json
import os
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
TARIFF_DIR = DATA_DIR / "tariffs"


def local_dir() -> Path:
    """Where this installation keeps its own data: saved homes, and tariffs published by an admin."""
    return Path(os.environ.get("BIJLI_LOCAL_DATA", Path(__file__).resolve().parent.parent.parent / "local_data"))


def published_dir() -> Path:
    return local_dir() / "tariffs" / "published"


@dataclass(frozen=True)
class Slab:
    max_units: float | None  # None means no upper limit
    rate: float  # Rs per kWh
    fixed_per_kw: float  # Rs per kW per month


@dataclass(frozen=True)
class SlabClass:
    previous_slab_benefit: bool
    slabs: tuple[Slab, ...]


@dataclass(frozen=True)
class TariffVersion:
    id: str
    name: str
    source_ref: str
    source_url: str
    notified_on: date
    effective_from: date
    effective_to: date | None
    review_after: date | None
    status: str
    slab_classes: dict[str, SlabClass]
    tou_min_sanctioned_kw: float
    tou_peak_rate: float
    tou_offpeak_rate: float
    tou_fixed_per_kw: float
    prepaid_rate: float
    prepaid_fixed_per_kw: float
    minimum_charge_1ph: float
    minimum_charge_3ph: float
    protected_max_units: float
    protected_months: int

    def covers_month(self, year: int, month: int) -> bool:
        """True if this version is in force at any point of the month."""
        first = date(year, month, 1)
        last = date(year, month, calendar.monthrange(year, month)[1])
        if self.effective_from > last:
            return False
        return self.effective_to is None or self.effective_to >= first


def _date(text: str | None) -> date | None:
    return date.fromisoformat(text) if text else None


def _parse_tariff(raw: dict) -> TariffVersion:
    classes = {
        name: SlabClass(
            previous_slab_benefit=spec["previous_slab_benefit"],
            slabs=tuple(Slab(s["max_units"], s["rate"], s["fixed_per_kw"]) for s in spec["slabs"]),
        )
        for name, spec in raw["slab_classes"].items()
    }
    tou, prepaid = raw["tou"], raw["prepaid"]
    minimum, protected = raw["minimum_charge"], raw["protected_rule"]
    return TariffVersion(
        id=raw["id"],
        name=raw["name"],
        source_ref=raw["source_ref"],
        source_url=raw["source_url"],
        notified_on=_date(raw["notified_on"]),
        effective_from=_date(raw["effective_from"]),
        effective_to=_date(raw.get("effective_to")),
        review_after=_date(raw.get("review_after")),
        status=raw["status"],
        slab_classes=classes,
        tou_min_sanctioned_kw=tou["min_sanctioned_kw"],
        tou_peak_rate=tou["peak_rate"],
        tou_offpeak_rate=tou["offpeak_rate"],
        tou_fixed_per_kw=tou["fixed_per_kw"],
        prepaid_rate=prepaid["rate"],
        prepaid_fixed_per_kw=prepaid["fixed_per_kw"],
        minimum_charge_1ph=minimum["single_phase"],
        minimum_charge_3ph=minimum["three_phase"],
        protected_max_units=protected["max_units_per_month"],
        protected_months=protected["months"],
    )


@lru_cache(maxsize=None)
def tariff_versions() -> tuple[TariffVersion, ...]:
    """Every tariff version on file, verified or not: the packaged ones, then any an admin published here."""
    files = sorted(TARIFF_DIR.glob("tariff_*.json")) + sorted(published_dir().glob("tariff_*.json"))
    versions: dict[str, TariffVersion] = {}
    for f in files:
        version = _parse_tariff(json.loads(f.read_text(encoding="utf-8")))
        versions[version.id] = version  # a local copy of the same id replaces the packaged one
    return tuple(versions.values())


def raw_tariff(version_id: str) -> dict:
    """The JSON a version was read from (for drafting a new version from it)."""
    for f in sorted(TARIFF_DIR.glob("tariff_*.json")) + sorted(published_dir().glob("tariff_*.json")):
        raw = json.loads(f.read_text(encoding="utf-8"))
        if raw.get("id") == version_id:
            return raw
    raise LookupError(f"No tariff version {version_id!r} on file.")


def refresh() -> None:
    """Forget cached tariff data, after an admin publishes a version."""
    tariff_versions.cache_clear()


def tariff_for(year: int, month: int, include_drafts: bool = False) -> TariffVersion:
    """The verified tariff version in force for a billing month.

    Draft versions are only for testing and never reach users' results. If
    several versions overlap the month, the most recent one wins.
    """
    allowed = {"verified", "draft"} if include_drafts else {"verified"}
    candidates = [v for v in tariff_versions() if v.status in allowed and v.covers_month(year, month)]
    if not candidates:
        raise LookupError(f"No verified tariff version covers {year}-{month:02d}.")
    return max(candidates, key=lambda v: v.effective_from)


@lru_cache(maxsize=None)
def _json(name: str) -> dict:
    return json.loads((TARIFF_DIR / name).read_text(encoding="utf-8"))


def peak_window(utility_group: str, month: int) -> tuple[float, float]:
    """Start and end hour of the TOU peak window, for example (17, 21)."""
    for window in _json("tou_windows.json")["windows"][utility_group]:
        if month in window["months"]:
            return float(window["start"]), float(window["end"])
    raise LookupError(f"No peak window for {utility_group} in month {month}.")


def peak_window_source(utility_group: str) -> dict:
    return _json("tou_windows.json")["sources"][utility_group]


def bill_components() -> list[dict]:
    """Adjustments and taxes that sit outside the energy charge."""
    return _json("bill_components.json")["components"]


def export_rate(mode: str) -> dict | None:
    """Export credit for 'net_billing' or 'net_metering'; None for no export."""
    for rate in _json("export_rates.json")["rates"]:
        if rate["mode"] == mode:
            return rate
    return None


def export_rates() -> list[dict]:
    return _json("export_rates.json")["rates"]


def validate_tariff(version: TariffVersion) -> list[str]:
    """Checks a version must pass before it can be marked verified.

    Each slab covers the units above the previous slab's limit, so limits
    that strictly increase give contiguous slabs with no gaps or overlaps.
    """
    problems: list[str] = []
    for name, cls in version.slab_classes.items():
        previous = 0.0
        for i, slab in enumerate(cls.slabs):
            if slab.max_units is None and i != len(cls.slabs) - 1:
                problems.append(f"{name}: only the last slab may be open-ended.")
            if slab.max_units is not None:
                if slab.max_units <= previous:
                    problems.append(f"{name}: slab limits must increase ({slab.max_units:g} after {previous:g}).")
                previous = slab.max_units
            if slab.rate <= 0:
                problems.append(f"{name}: every rate must be positive.")
            if slab.fixed_per_kw < 0:
                problems.append(f"{name}: fixed charges can't be negative.")
    for label, value in (
        ("TOU peak rate", version.tou_peak_rate),
        ("TOU off-peak rate", version.tou_offpeak_rate),
        ("prepaid rate", version.prepaid_rate),
    ):
        if value <= 0:
            problems.append(f"The {label} must be positive.")
    if version.tou_peak_rate < version.tou_offpeak_rate:
        problems.append("The TOU peak rate is below the off-peak rate.")
    if version.effective_to is not None and version.effective_to < version.effective_from:
        problems.append("effective_to is before effective_from.")
    return problems
