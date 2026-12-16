"""What-if: the same household with one change, over the next twelve months.

Both sides use the calibration from the household's real bills, so a
change can't move the usage scale k, and the same billing class (a class
change needs six months of new bills). The months are planned with the
same optimizer, so the comparison is plan against plan.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace

from .calibration import calibrate
from .models.appliances import appliance_library, from_type
from .models.household import Household, StorageSystem
from .planner import DEFAULT_METHOD, plan_day
from .tariffs.repository import TariffVersion, tariff_for, tariff_versions

CHANGES = {
    "panels": "More solar panels",
    "battery": "A battery",
    "inverter_ac": "Inverter ACs instead of fixed-speed ones",
    "tariff": "A different tariff version",
}
ESSENTIAL_BACKUP = ("fan", "led_bulb", "fridge", "wifi_router", "led_tv")


@dataclass
class MonthCompare:
    year: int
    month: int
    before_rs: float  # net payable: the bill, less any surplus credit
    after_rs: float
    before_units: float  # units imported
    after_units: float

    @property
    def saving_rs(self) -> float:
        return self.before_rs - self.after_rs


@dataclass
class WhatIfResult:
    change: str
    title: str
    months: list[MonthCompare]
    cost_rs: float | None
    notes: list[str] = field(default_factory=list)

    @property
    def annual_before(self) -> float:
        return sum(m.before_rs for m in self.months)

    @property
    def annual_after(self) -> float:
        return sum(m.after_rs for m in self.months)

    @property
    def annual_saving(self) -> float:
        return self.annual_before - self.annual_after

    @property
    def payback_years(self) -> float | None:
        """Years for the saving to repay the cost, at this year's prices; None if it never does."""
        if not self.cost_rs or self.annual_saving <= 0:
            return None
        return self.cost_rs / self.annual_saving


def apply_change(home: Household, change: dict) -> tuple[Household, TariffVersion | None, str, list[str]]:
    """The changed household (and tariff, for a tariff what-if), a title, and notes on what was assumed."""
    kind = change.get("kind")
    notes: list[str] = []
    if kind == "panels":
        add = float(change.get("add_kwp", 2.0))
        if add <= 0:
            raise ValueError("Add at least some panel capacity (kWp).")
        export = change.get("export_mode") or home.export_mode
        if home.pv_kwp <= 0 and export == "none":
            notes.append("With no export agreement, solar the house can't use at once is wasted; choose net billing to count exports.")
        new = replace(home, pv_kwp=home.pv_kwp + add, export_mode=export)
        return new, None, f"{add:g} kWp more panels ({home.pv_kwp:g} to {home.pv_kwp + add:g} kWp)", notes
    if kind == "battery":
        storage = StorageSystem(
            setup=change.get("setup", "hybrid"),
            chemistry=change.get("chemistry", "lithium"),
            capacity_kwh=float(change.get("capacity_kwh", 5.0)),
            price_rs=change.get("cost_rs"),
        )
        appliances = home.appliances
        if not any(a.on_backup for a in appliances):
            appliances = [replace(a, on_backup=(a.type_id or "").startswith(ESSENTIAL_BACKUP)) for a in appliances]
            notes.append("No circuit was marked as backed up, so fans, lights, the fridge, the router and the TV are assumed on backup.")
        if storage.setup == "hybrid" and home.pv_kwp <= 0:
            notes.append("A hybrid inverter without panels charges only from the grid.")
        if not storage.price_rs:
            notes.append("No battery price entered, so wear isn't counted and there's no payback time.")
        title = f"A {storage.capacity_kwh:g} kWh {'lithium' if storage.chemistry == 'lithium' else 'lead-acid'} battery on a {'hybrid inverter' if storage.setup == 'hybrid' else 'UPS'}"
        if home.storage is not None:
            title += f" (instead of the {home.storage.capacity_kwh:g} kWh one)"
        return replace(home, storage=storage, appliances=appliances), None, title, notes
    if kind == "inverter_ac":
        library = appliance_library()
        only = change.get("appliance_key")
        swapped, appliances = [], []
        for a in home.appliances:
            type_id = a.type_id or ""
            target = type_id.replace("ac_non_inverter_", "ac_inverter_")
            if type_id.startswith("ac_non_inverter_") and target in library and (only is None or a.key == only):
                appliances.append(
                    from_type(target, a.quantity, key=a.key, name=a.name.replace("non-inverter", "inverter"),
                              hours_summer=a.hours_summer, hours_winter=a.hours_winter, days_per_week=a.days_per_week,
                              usual_start=a.usual_start, on_backup=a.on_backup, precool=a.precool)
                )
                swapped.append(a.name)
            else:
                appliances.append(a)
        if not swapped:
            raise ValueError("No fixed-speed (non-inverter) AC to replace.")
        notes.append("Same hours of use; the inverter model's average power from the appliance library.")
        return replace(home, appliances=appliances), None, "Inverter AC instead of " + ", ".join(swapped), notes
    if kind == "tariff":
        wanted = change.get("tariff_id")
        version = next((v for v in tariff_versions() if v.id == wanted), None)
        if version is None:
            raise ValueError(f"No tariff version {wanted!r} on file.")
        if version.status != "verified":
            notes.append(f"{version.id} is a {version.status} version, not yet verified: treat the result as a preview.")
        return home, version, f"Tariff {version.id} ({version.source_ref})", notes
    raise ValueError(f"Unknown change: {kind!r}. Choose from {', '.join(CHANGES)}.")


def next_months(year: int, month: int, count: int) -> list[tuple[int, int]]:
    out = []
    for i in range(count):
        m = (month - 1 + i) % 12 + 1
        out.append((year + (month - 1 + i) // 12, m))
    return out


def what_if(home: Household, change: dict, year: int, month: int, months: int = 12, method: str = DEFAULT_METHOD) -> WhatIfResult:
    new_home, tariff, title, notes = apply_change(home, change)
    calibration = calibrate(home)
    rows = []
    skipped = []
    for y, m in next_months(year, month, months):
        try:
            tariff_for(y, m)
        except LookupError:
            skipped.append(f"{y}-{m:02d}")
            continue
        before = plan_day(home, y, m, method=method, detail=False, calibration=calibration)
        after = plan_day(new_home, y, m, method=method, detail=False, calibration=calibration, tariff=tariff)
        rows.append(MonthCompare(y, m, before.bill_plan.net_cost, after.bill_plan.net_cost, before.usage_plan.import_kwh, after.usage_plan.import_kwh))
    if skipped:
        notes.append("No verified tariff for " + ", ".join(skipped) + ", so those months are left out.")
    notes.append("Both sides keep today's billing class and usage calibration.")
    cost = change.get("cost_rs")
    return WhatIfResult(change["kind"], title, rows, float(cost) if cost else None, notes)
