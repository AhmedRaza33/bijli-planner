"""The default appliance library."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache

from ..tariffs.repository import DATA_DIR
from .household import Appliance


@dataclass(frozen=True)
class ApplianceType:
    id: str
    name: str
    power_w: float
    power_min_w: float
    power_max_w: float
    hours_summer: float
    hours_winter: float
    days_per_week: float
    role: str
    run: str
    usual_start: int
    window_start: int
    window_end: int
    source: str
    min_run_minutes: float = 0.0
    aliases: tuple[str, ...] = ()  # other names people search for, including Roman Urdu


@lru_cache(maxsize=None)
def appliance_library() -> dict[str, ApplianceType]:
    raw = json.loads((DATA_DIR / "appliances.json").read_text(encoding="utf-8"))
    return {a["id"]: ApplianceType(**{**a, "aliases": tuple(a.get("aliases", ()))}) for a in raw["appliances"]}


def power_ranges() -> dict[str, tuple[float, float]]:
    return {t.id: (t.power_min_w, t.power_max_w) for t in appliance_library().values()}


def from_type(type_id: str, quantity: int = 1, key: str | None = None, **overrides) -> Appliance:
    """A household appliance that starts from the library defaults."""
    t = appliance_library()[type_id]
    values = dict(
        key=key or type_id,
        name=t.name,
        quantity=quantity,
        power_w=t.power_w,
        hours_summer=t.hours_summer,
        hours_winter=t.hours_winter,
        days_per_week=t.days_per_week,
        role=t.role,
        run=t.run,
        usual_start=t.usual_start,
        window_start=t.window_start,
        window_end=t.window_end,
        type_id=type_id,
        min_run_minutes=t.min_run_minutes,
    )
    values.update(overrides)
    return Appliance(**values)
