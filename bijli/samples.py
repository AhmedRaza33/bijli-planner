"""The five fixed test homes from the design doc, built from the appliance library."""

from __future__ import annotations

import json
from collections import Counter

from .models.appliances import from_type
from .models.household import BillRecord, Household, OutageWindow, StorageSystem
from .tariffs.repository import DATA_DIR


def _home(spec: dict) -> Household:
    counts: Counter[str] = Counter()
    appliances = []
    for item in spec["appliances"]:
        item = dict(item)
        type_id, quantity = item.pop("type_id"), item.pop("quantity", 1)
        counts[type_id] += 1
        key = type_id if counts[type_id] == 1 else f"{type_id}_{counts[type_id]}"
        appliances.append(from_type(type_id, quantity, key=key, **item))
    storage = spec.get("storage")
    return Household(
        name=spec["name"],
        utility=spec["utility"],
        city=spec["city"],
        sanctioned_load_kw=spec["sanctioned_load_kw"],
        phase=spec["phase"],
        consumer_class=spec.get("consumer_class", "auto"),
        export_mode=spec.get("export_mode", "none"),
        pv_kwp=spec.get("pv_kwp", 0.0),
        appliances=appliances,
        bills=[BillRecord(**b) for b in spec.get("bills", [])],
        storage=StorageSystem(**storage) if storage else None,
        outages=[OutageWindow(**w) for w in spec.get("outages", [])],
    )


def sample_homes() -> dict[str, Household]:
    raw = json.loads((DATA_DIR / "sample_homes.json").read_text(encoding="utf-8"))
    homes = [_home(spec) for spec in raw["homes"]]
    return {home.name: home for home in homes}
