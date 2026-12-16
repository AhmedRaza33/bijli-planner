"""Household input: the connection, solar system, appliances and past bills."""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass, field, fields

import numpy as np

UTILITIES = {
    "IESCO": "XWDISCO",
    "LESCO": "XWDISCO",
    "GEPCO": "XWDISCO",
    "FESCO": "XWDISCO",
    "MEPCO": "XWDISCO",
    "PESCO": "XWDISCO",
    "HESCO": "XWDISCO",
    "SEPCO": "XWDISCO",
    "QESCO": "XWDISCO",
    "TESCO": "XWDISCO",
    "HAZECO": "XWDISCO",
    "K-Electric": "KE",
}
UTILITY_NAMES = {
    "IESCO": "IESCO (Islamabad)",
    "LESCO": "LESCO (Lahore)",
    "GEPCO": "GEPCO (Gujranwala)",
    "FESCO": "FESCO (Faisalabad)",
    "MEPCO": "MEPCO (Multan)",
    "PESCO": "PESCO (Peshawar)",
    "HESCO": "HESCO (Hyderabad)",
    "SEPCO": "SEPCO (Sukkur)",
    "QESCO": "QESCO (Quetta)",
    "TESCO": "TESCO (Tribal districts)",
    "HAZECO": "HAZECO (Hazara)",
    "K-Electric": "K-Electric (Karachi)",
}
ROLES = ("essential", "flexible", "comfort")
RUN_MODES = ("fixed", "pausable", "one_go")
EXPORT_MODES = ("none", "net_billing", "net_metering")
CLASS_CHOICES = ("auto", "lifeline", "protected", "unprotected", "prepaid")
SUMMER_MONTHS = frozenset(range(4, 11))  # April to October; an assumption the user can't change yet


def season_of(month: int) -> str:
    return "summer" if month in SUMMER_MONTHS else "winter"


@dataclass
class Appliance:
    """One kind of appliance in the home, with the household's own values."""

    key: str  # unique within the home
    name: str
    quantity: int
    power_w: float  # per unit, while running
    hours_summer: float  # running hours on a day it is used
    hours_winter: float
    days_per_week: float = 7
    role: str = "essential"  # essential, flexible or comfort
    run: str = "fixed"  # fixed, pausable or one_go; only flexible appliances move
    usual_start: int = 18  # hour the household usually starts it
    window_start: int = 0  # flexible appliances may run from this hour...
    window_end: int = 24  # ...until this hour
    type_id: str | None = None
    on_backup: bool = False  # wired to the UPS or inverter's backed-up circuit
    min_run_minutes: float = 0.0  # pausable appliances: once on, run at least this long
    precool: bool = False  # ACs: let the plan run it earlier to pre-cool the room

    def hours(self, month: int) -> float:
        return self.hours_summer if season_of(month) == "summer" else self.hours_winter

    @property
    def is_flexible(self) -> bool:
        return self.role == "flexible" and self.run in ("pausable", "one_go")

    def daily_kwh(self, month: int) -> float:
        """Energy on an average day of the month."""
        return self.quantity * self.power_w / 1000 * self.hours(month) * self.days_per_week / 7


@dataclass
class BillRecord:
    """Units from one past bill."""

    year: int
    month: int
    units: float  # units imported from the grid
    peak_units: float | None = None  # TOU meters only
    export_units: float = 0.0
    mdi_kw: float | None = None
    amount_rs: float | None = None


@dataclass
class StorageSystem:
    """A UPS or hybrid inverter and its battery. Blank values take the chemistry's defaults."""

    setup: str = "ups"  # ups or hybrid
    chemistry: str = "lead_acid"  # lead_acid or lithium
    capacity_kwh: float = 2.4  # nameplate
    usable_fraction: float | None = None  # depth of discharge allowed
    round_trip_eff: float | None = None  # battery alone, DC to DC
    inverter_eff: float | None = None  # battery to household AC
    max_charge_kw: float | None = None
    max_discharge_kw: float | None = None
    idle_w: float = 40.0  # inverter's own draw, all day
    reserve_kwh: float = 0.0  # kept for unplanned outages
    price_rs: float | None = None  # what the battery cost; sets the wear cost
    cycle_life: float | None = None
    grid_charging_allowed: bool = True


@dataclass
class OutageWindow:
    """Usual load-shedding hours. end_hour below start_hour wraps past midnight."""

    start_hour: float
    end_hour: float
    days_per_week: float = 7.0

    def hours(self) -> float:
        return (self.end_hour - self.start_hour) % 24 or 24.0

    def covers(self, hour: float) -> bool:
        return (hour - self.start_hour) % 24 < self.hours()


@dataclass
class Household:
    name: str = "My home"
    utility: str = "LESCO"
    city: str = "Lahore"
    sanctioned_load_kw: float = 3.0
    phase: int = 1
    consumer_class: str = "auto"  # TOU is set automatically from the sanctioned load
    export_mode: str = "none"
    pv_kwp: float = 0.0
    extra_loss_pct: float = 0.0  # shading and dust, on top of PVGIS's 14%
    import_limit_kw: float | None = None  # main breaker; None means no limit
    filer: bool = True  # on the active taxpayer list
    fca_rs_per_kwh: float | None = None
    electricity_duty_pct: float | None = None
    ptv_fee_rs: float = 0.0
    appliances: list[Appliance] = field(default_factory=list)
    bills: list[BillRecord] = field(default_factory=list)
    storage: StorageSystem | None = None
    outages: list[OutageWindow] = field(default_factory=list)
    ac_set_c: float = 26.0  # the room temperature the ACs usually hold
    ac_min_c: float = 22.0  # pre-cooling never goes below this
    comfort_point_rs: float = 100.0  # what one comfort point is worth, Rs a month (slab guard, assumption S2)

    @property
    def utility_group(self) -> str:
        return UTILITIES[self.utility]

    @property
    def outage_days_share(self) -> float:
        """Share of days with load-shedding (all windows are taken to fall on the same days)."""
        return max((min(max(w.days_per_week, 0.0), 7.0) / 7 for w in self.outages), default=0.0)

    def grid_on(self, slots: int = 24, slot_hours: float = 1.0) -> np.ndarray:
        """1 in slots with grid power on a load-shedding day, 0 when most of the slot is in an outage."""
        on = np.ones(slots)
        for t in range(slots):
            middle = (t + 0.5) * slot_hours
            if any(w.covers(middle) for w in self.outages if w.days_per_week > 0):
                on[t] = 0.0
        return on

    @property
    def flexible_appliances(self) -> list[Appliance]:
        return [a for a in self.appliances if a.is_flexible and a.quantity > 0]

    def recent_bills(self) -> list[BillRecord]:
        return sorted(self.bills, key=lambda b: (b.year, b.month))

    def to_dict(self) -> dict:
        return asdict(self)

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)

    @classmethod
    def from_dict(cls, data: dict) -> Household:
        known = {f.name for f in fields(cls)}
        values = {k: v for k, v in data.items() if k in known}
        values["appliances"] = [_build(Appliance, a) for a in data.get("appliances", [])]
        values["bills"] = [_build(BillRecord, b) for b in data.get("bills", [])]
        storage = data.get("storage")
        values["storage"] = _build(StorageSystem, storage) if storage else None
        values["outages"] = [_build(OutageWindow, w) for w in data.get("outages", [])]
        return cls(**values)

    @classmethod
    def from_json(cls, text: str) -> Household:
        return cls.from_dict(json.loads(text))


def _build(kind, data: dict):
    known = {f.name for f in fields(kind)}
    return kind(**{k: v for k, v in data.items() if k in known})


def check_household(home: Household, power_ranges: dict[str, tuple[float, float]] | None = None) -> list[str]:
    """Input checks that catch mistakes early. Returns plain-language problems."""
    problems: list[str] = []
    if home.utility not in UTILITIES:
        problems.append(f"Unknown utility: {home.utility}.")
    if home.sanctioned_load_kw <= 0:
        problems.append("Sanctioned load must be more than 0 kW.")
    if home.pv_kwp < 0:
        problems.append("Solar size can't be negative.")
    if home.pv_kwp > 0 and home.export_mode not in EXPORT_MODES:
        problems.append(f"Unknown export mode: {home.export_mode}.")
    if not 0 <= home.extra_loss_pct < 100:
        problems.append("Extra solar losses must be between 0% and 100%.")
    keys = [a.key for a in home.appliances]
    if len(keys) != len(set(keys)):
        problems.append("Two appliances share the same key.")
    s = home.storage
    if s is not None:
        if s.setup not in ("ups", "hybrid") or s.chemistry not in ("lead_acid", "lithium"):
            problems.append("Backup: unknown setup or battery type.")
        if s.capacity_kwh <= 0:
            problems.append("Battery capacity must be more than 0 kWh.")
        for label, value in (("usable share", s.usable_fraction), ("round-trip efficiency", s.round_trip_eff), ("inverter efficiency", s.inverter_eff)):
            if value is not None and not 0 < value <= 1:
                problems.append(f"Battery {label} must be between 0 and 1.")
        for label, value in (("charge power", s.max_charge_kw), ("discharge power", s.max_discharge_kw), ("cycle life", s.cycle_life)):
            if value is not None and value <= 0:
                problems.append(f"Battery {label} must be more than 0.")
        if s.reserve_kwh < 0 or (s.price_rs is not None and s.price_rs < 0):
            problems.append("Battery reserve and price can't be negative.")
        if s.setup == "ups" and home.pv_kwp > 0 and not s.grid_charging_allowed:
            problems.append("A UPS charges from the grid; allow grid charging or choose a hybrid inverter.")
    if home.storage is None and any(a.on_backup for a in home.appliances):
        problems.append("Some appliances are marked as on backup, but no UPS or inverter is entered.")
    for w in home.outages:
        if not (0 <= w.start_hour < 24 and 0 <= w.end_hour <= 24) or w.start_hour == w.end_hour:
            problems.append(f"Load-shedding {w.start_hour:g}-{w.end_hour:g}: hours must be 0-24 and not equal.")
        if not 0 <= w.days_per_week <= 7:
            problems.append("Load-shedding days a week must be between 0 and 7.")
    if not 16 <= home.ac_min_c <= home.ac_set_c <= 32:
        problems.append("AC temperatures must satisfy 16 C <= lowest <= usual setting <= 32 C.")
    for a in home.appliances:
        if a.quantity < 0:
            problems.append(f"{a.name}: quantity can't be negative.")
        if a.power_w <= 0:
            problems.append(f"{a.name}: power must be more than 0 W.")
        if power_ranges and a.type_id in power_ranges:
            low, high = power_ranges[a.type_id]
            if not low <= a.power_w <= high:
                problems.append(f"{a.name}: {a.power_w:g} W is outside the usual {low:g}-{high:g} W. Check the label.")
        for label, hours in (("summer", a.hours_summer), ("winter", a.hours_winter)):
            if not 0 <= hours <= 24:
                problems.append(f"{a.name}: {label} hours must be between 0 and 24.")
        if not 0 <= a.days_per_week <= 7:
            problems.append(f"{a.name}: days a week must be between 0 and 7.")
        if not 0 <= a.usual_start <= 23:
            problems.append(f"{a.name}: usual start must be an hour from 0 to 23.")
        if a.role not in ROLES or a.run not in RUN_MODES:
            problems.append(f"{a.name}: unknown role or run mode.")
        elif a.role == "flexible" and a.run == "fixed":
            problems.append(f"{a.name}: a flexible appliance must either pause or run in one go; it stays at its usual time for now.")
        if a.is_flexible:
            if not 0 <= a.window_start < a.window_end <= 24:
                problems.append(f"{a.name}: the allowed window must run forward within the day (0-24).")
                continue
            length = a.window_end - a.window_start
            longest = max(a.hours_summer, a.hours_winter)
            needed = math.ceil(longest - 1e-9) if a.run == "one_go" else longest
            if needed > length:
                problems.append(
                    f"{a.name}: needs {longest:g} h but its window {a.window_start}:00-{a.window_end}:00 is only {length} h."
                )
    return problems
