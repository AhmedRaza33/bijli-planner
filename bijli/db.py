"""The database: SQLAlchemy models for the design doc's three groups of tables.

Reference data (tariffs, TOU windows, bill components, export rates,
locations, solar profiles, appliance types) is seeded from the packaged
JSON and CSV files, so the files stay the single source of truth and the
tables can be rebuilt at any time. Household data and results are the
user's. SQLite is the default (a file on this computer); set DATABASE_URL
to use PostgreSQL instead, for example postgresql+psycopg://user:pw@host/bijli.
"""

from __future__ import annotations

import csv
import json
import os
from datetime import date, datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    delete,
    event,
    select,
)
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker

from .tariffs import repository
from .tariffs.repository import DATA_DIR, TARIFF_DIR


def default_url() -> str:
    return os.environ.get("DATABASE_URL") or f"sqlite:///{(repository.local_dir() / 'bijli.db').as_posix()}"


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    type_annotation_map = {dict: JSON, list: JSON}


# --- Reference data ---------------------------------------------------------------------------------


class TariffVersionRow(Base):
    __tablename__ = "tariff_version"
    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    source_ref: Mapped[str] = mapped_column(String(120))
    source_url: Mapped[str] = mapped_column(String(400))
    notified_on: Mapped[date | None] = mapped_column(Date)
    effective_from: Mapped[date] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20))
    raw: Mapped[dict] = mapped_column(JSON)
    rates: Mapped[list[TariffRateRow]] = relationship(back_populates="version", cascade="all, delete-orphan")


class TariffRateRow(Base):
    __tablename__ = "tariff_rate"
    id: Mapped[int] = mapped_column(primary_key=True)
    tariff_version_id: Mapped[str] = mapped_column(ForeignKey("tariff_version.id", ondelete="CASCADE"))
    consumer_class: Mapped[str] = mapped_column(String(20))
    slab_index: Mapped[int] = mapped_column(Integer)
    max_units: Mapped[float | None] = mapped_column(Float)
    rate: Mapped[float] = mapped_column(Float)
    fixed_per_kw: Mapped[float] = mapped_column(Float)
    version: Mapped[TariffVersionRow] = relationship(back_populates="rates")


class TouWindowRow(Base):
    __tablename__ = "tou_window"
    id: Mapped[int] = mapped_column(primary_key=True)
    utility_group: Mapped[str] = mapped_column(String(20))
    months: Mapped[list] = mapped_column(JSON)
    start_hour: Mapped[float] = mapped_column(Float)
    end_hour: Mapped[float] = mapped_column(Float)


class BillComponentRow(Base):
    __tablename__ = "bill_component"
    code: Mapped[str] = mapped_column(String(20), primary_key=True)
    label: Mapped[str] = mapped_column(String(120))
    basis: Mapped[str] = mapped_column(String(40))
    source_ref: Mapped[str | None] = mapped_column(String(200))
    raw: Mapped[dict] = mapped_column(JSON)


class ExportRateRow(Base):
    __tablename__ = "export_rate"
    mode: Mapped[str] = mapped_column(String(20), primary_key=True)
    basis: Mapped[str] = mapped_column(String(20))
    rate: Mapped[float] = mapped_column(Float)
    period: Mapped[str | None] = mapped_column(String(40))
    source_ref: Mapped[str | None] = mapped_column(String(200))


class LocationRow(Base):
    __tablename__ = "location"
    name: Mapped[str] = mapped_column(String(60), primary_key=True)
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    default_utility: Mapped[str | None] = mapped_column(String(20))


class SolarHourlyRow(Base):
    __tablename__ = "solar_hourly"
    city: Mapped[str] = mapped_column(String(60), primary_key=True)
    month: Mapped[int] = mapped_column(Integer, primary_key=True)
    hour: Mapped[int] = mapped_column(Integer, primary_key=True)
    kw_per_kwp: Mapped[float] = mapped_column(Float)


class SolarDailyStatsRow(Base):
    __tablename__ = "solar_daily_stats"
    city: Mapped[str] = mapped_column(String(60), primary_key=True)
    month: Mapped[int] = mapped_column(Integer, primary_key=True)
    mean_kwh_per_kwp_day: Mapped[float] = mapped_column(Float)
    p10: Mapped[float] = mapped_column(Float)
    p50: Mapped[float] = mapped_column(Float)
    p90: Mapped[float] = mapped_column(Float)


class ApplianceTypeRow(Base):
    __tablename__ = "appliance_type"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    power_w: Mapped[float] = mapped_column(Float)
    power_min_w: Mapped[float] = mapped_column(Float)
    power_max_w: Mapped[float] = mapped_column(Float)
    role: Mapped[str] = mapped_column(String(20))
    run: Mapped[str] = mapped_column(String(20))
    aliases: Mapped[list] = mapped_column(JSON)
    source: Mapped[str] = mapped_column(Text)


# --- Household data ---------------------------------------------------------------------------------


class HouseholdRow(Base):
    __tablename__ = "household"
    __table_args__ = (UniqueConstraint("owner", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    owner: Mapped[str] = mapped_column(String(64), default="local")  # a random id per browser, or "local"
    name: Mapped[str] = mapped_column(String(120))
    utility: Mapped[str] = mapped_column(String(20))
    city: Mapped[str] = mapped_column(String(60))
    sanctioned_load_kw: Mapped[float] = mapped_column(Float)
    phase: Mapped[int] = mapped_column(Integer)
    consumer_class: Mapped[str] = mapped_column(String(20))
    export_mode: Mapped[str] = mapped_column(String(20))
    pv_kwp: Mapped[float] = mapped_column(Float)
    extra_loss_pct: Mapped[float] = mapped_column(Float, default=0.0)
    import_limit_kw: Mapped[float | None] = mapped_column(Float)
    filer: Mapped[bool] = mapped_column(Boolean, default=True)
    fca_rs_per_kwh: Mapped[float | None] = mapped_column(Float)
    electricity_duty_pct: Mapped[float | None] = mapped_column(Float)
    ptv_fee_rs: Mapped[float] = mapped_column(Float, default=0.0)
    ac_set_c: Mapped[float] = mapped_column(Float, default=26.0)
    ac_min_c: Mapped[float] = mapped_column(Float, default=22.0)
    comfort_point_rs: Mapped[float] = mapped_column(Float, default=100.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=_now, onupdate=_now)
    appliances: Mapped[list[HouseholdApplianceRow]] = relationship(cascade="all, delete-orphan", order_by="HouseholdApplianceRow.position")
    bills: Mapped[list[BillRecordRow]] = relationship(cascade="all, delete-orphan")
    storage: Mapped[StorageSystemRow | None] = relationship(cascade="all, delete-orphan", uselist=False)
    outages: Mapped[list[OutageWindowRow]] = relationship(cascade="all, delete-orphan")
    runs: Mapped[list[OptimizationRunRow]] = relationship(cascade="all, delete-orphan", back_populates="household")


class HouseholdApplianceRow(Base):
    __tablename__ = "household_appliance"
    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("household.id", ondelete="CASCADE"))
    position: Mapped[int] = mapped_column(Integer)
    key: Mapped[str] = mapped_column(String(60))
    type_id: Mapped[str | None] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    quantity: Mapped[int] = mapped_column(Integer)
    power_w: Mapped[float] = mapped_column(Float)
    hours_summer: Mapped[float] = mapped_column(Float)
    hours_winter: Mapped[float] = mapped_column(Float)
    days_per_week: Mapped[float] = mapped_column(Float)
    role: Mapped[str] = mapped_column(String(20))
    run: Mapped[str] = mapped_column(String(20))
    usual_start: Mapped[float] = mapped_column(Float)
    window_start: Mapped[float] = mapped_column(Float)
    window_end: Mapped[float] = mapped_column(Float)
    on_backup: Mapped[bool] = mapped_column(Boolean, default=False)
    min_run_minutes: Mapped[float] = mapped_column(Float, default=0.0)
    precool: Mapped[bool] = mapped_column(Boolean, default=False)


class BillRecordRow(Base):
    __tablename__ = "bill_record"
    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("household.id", ondelete="CASCADE"))
    year: Mapped[int] = mapped_column(Integer)
    month: Mapped[int] = mapped_column(Integer)
    units: Mapped[float] = mapped_column(Float)
    peak_units: Mapped[float | None] = mapped_column(Float)
    export_units: Mapped[float] = mapped_column(Float, default=0.0)
    mdi_kw: Mapped[float | None] = mapped_column(Float)
    amount_rs: Mapped[float | None] = mapped_column(Float)


class StorageSystemRow(Base):
    __tablename__ = "storage_system"
    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("household.id", ondelete="CASCADE"), unique=True)
    setup: Mapped[str] = mapped_column(String(10))
    chemistry: Mapped[str] = mapped_column(String(20))
    capacity_kwh: Mapped[float] = mapped_column(Float)
    usable_fraction: Mapped[float | None] = mapped_column(Float)
    round_trip_eff: Mapped[float | None] = mapped_column(Float)
    inverter_eff: Mapped[float | None] = mapped_column(Float)
    max_charge_kw: Mapped[float | None] = mapped_column(Float)
    max_discharge_kw: Mapped[float | None] = mapped_column(Float)
    idle_w: Mapped[float] = mapped_column(Float, default=40.0)
    reserve_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    price_rs: Mapped[float | None] = mapped_column(Float)
    cycle_life: Mapped[float | None] = mapped_column(Float)
    grid_charging_allowed: Mapped[bool] = mapped_column(Boolean, default=True)


class OutageWindowRow(Base):
    __tablename__ = "outage_window"
    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("household.id", ondelete="CASCADE"))
    start_hour: Mapped[float] = mapped_column(Float)
    end_hour: Mapped[float] = mapped_column(Float)
    days_per_week: Mapped[float] = mapped_column(Float, default=7.0)


# --- Results ----------------------------------------------------------------------------------------


class OptimizationRunRow(Base):
    __tablename__ = "optimization_run"
    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int | None] = mapped_column(ForeignKey("household.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)
    year: Mapped[int] = mapped_column(Integer)
    month: Mapped[int] = mapped_column(Integer)
    horizon: Mapped[str] = mapped_column(String(10), default="day")
    slot_minutes: Mapped[int] = mapped_column(Integer)
    scenario: Mapped[str] = mapped_column(String(20))
    tariff_version_id: Mapped[str] = mapped_column(String(48))
    export_basis: Mapped[str | None] = mapped_column(String(40))
    algorithm: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20))
    cost_rs: Mapped[float] = mapped_column(Float)
    baseline_cost_rs: Mapped[float] = mapped_column(Float)
    objective_rs: Mapped[float] = mapped_column(Float)
    solve_ms: Mapped[float] = mapped_column(Float)
    inputs: Mapped[dict] = mapped_column(JSON)
    household: Mapped[HouseholdRow | None] = relationship(back_populates="runs")
    slots: Mapped[list[SlotResultRow]] = relationship(cascade="all, delete-orphan", order_by="SlotResultRow.slot")
    items: Mapped[list[ScheduleItemRow]] = relationship(cascade="all, delete-orphan")
    bills: Mapped[list[BillEstimateRow]] = relationship(cascade="all, delete-orphan")


class SlotResultRow(Base):
    __tablename__ = "slot_result"
    run_id: Mapped[int] = mapped_column(ForeignKey("optimization_run.id", ondelete="CASCADE"), primary_key=True)
    slot: Mapped[int] = mapped_column(Integer, primary_key=True)
    solar_kw: Mapped[float] = mapped_column(Float)
    load_kw: Mapped[float] = mapped_column(Float)
    import_kw: Mapped[float] = mapped_column(Float)
    export_kw: Mapped[float] = mapped_column(Float)
    charge_kw: Mapped[float] = mapped_column(Float, default=0.0)
    discharge_kw: Mapped[float] = mapped_column(Float, default=0.0)
    battery_kwh: Mapped[float | None] = mapped_column(Float)
    price: Mapped[float] = mapped_column(Float)
    marginal_value: Mapped[float | None] = mapped_column(Float)


class ScheduleItemRow(Base):
    __tablename__ = "schedule_item"
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("optimization_run.id", ondelete="CASCADE"))
    appliance_key: Mapped[str] = mapped_column(String(60))
    start_slot: Mapped[int | None] = mapped_column(Integer)
    planned: Mapped[str] = mapped_column(String(200))
    energy_kwh: Mapped[float] = mapped_column(Float)
    saving_rs: Mapped[float] = mapped_column(Float, default=0.0)
    reason: Mapped[str] = mapped_column(Text)


class BillEstimateRow(Base):
    __tablename__ = "bill_estimate"
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("optimization_run.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(20))  # current_habits or plan
    units: Mapped[int] = mapped_column(Integer)
    energy_rs: Mapped[float] = mapped_column(Float)
    fixed_rs: Mapped[float] = mapped_column(Float)
    adjustments_rs: Mapped[float] = mapped_column(Float)
    taxes_rs: Mapped[float] = mapped_column(Float)
    payable_rs: Mapped[float] = mapped_column(Float)
    export_credit_rs: Mapped[float] = mapped_column(Float)
    is_estimate: Mapped[bool] = mapped_column(Boolean, default=True)


# --- Engine and seeding -----------------------------------------------------------------------------


def make_engine(url: str | None = None) -> Engine:
    url = url or default_url()
    if url.startswith("sqlite:///"):
        from pathlib import Path

        Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(url, future=True, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {})
    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def _foreign_keys(dbapi_connection, _):  # SQLite enforces foreign keys only when asked
            dbapi_connection.execute("PRAGMA foreign_keys = ON")
    Base.metadata.create_all(engine)
    return engine


def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(engine, expire_on_commit=False, future=True)


def _date(text: str | None) -> date | None:
    return date.fromisoformat(text) if text else None


def seed_reference(session: Session) -> dict[str, int]:
    """Rebuild every reference table from the packaged data files (and admin-published tariffs)."""
    for table in (TariffRateRow, TariffVersionRow, TouWindowRow, BillComponentRow, ExportRateRow, LocationRow, SolarHourlyRow, SolarDailyStatsRow, ApplianceTypeRow):
        session.execute(delete(table))
    counts: dict[str, int] = {}
    files = sorted(TARIFF_DIR.glob("tariff_*.json")) + sorted(repository.published_dir().glob("tariff_*.json"))
    versions: dict[str, dict] = {}
    for f in files:
        raw = json.loads(f.read_text(encoding="utf-8"))
        versions[raw["id"]] = raw
    for raw in versions.values():
        row = TariffVersionRow(
            id=raw["id"], name=raw["name"], source_ref=raw["source_ref"], source_url=raw["source_url"],
            notified_on=_date(raw.get("notified_on")), effective_from=_date(raw["effective_from"]),
            effective_to=_date(raw.get("effective_to")), status=raw["status"], raw=raw,
        )
        for cls, spec in raw["slab_classes"].items():
            for i, slab in enumerate(spec["slabs"]):
                row.rates.append(TariffRateRow(consumer_class=cls, slab_index=i, max_units=slab["max_units"], rate=slab["rate"], fixed_per_kw=slab["fixed_per_kw"]))
        session.add(row)
    counts["tariff_version"] = len(versions)
    windows = json.loads((TARIFF_DIR / "tou_windows.json").read_text(encoding="utf-8"))["windows"]
    for group, items in windows.items():
        for w in items:
            session.add(TouWindowRow(utility_group=group, months=w["months"], start_hour=w["start"], end_hour=w["end"]))
    for c in json.loads((TARIFF_DIR / "bill_components.json").read_text(encoding="utf-8"))["components"]:
        session.add(BillComponentRow(code=c["code"], label=c["label"], basis=c["basis"], source_ref=c.get("source_ref"), raw=c))
    for r in json.loads((TARIFF_DIR / "export_rates.json").read_text(encoding="utf-8"))["rates"]:
        session.add(ExportRateRow(mode=r["mode"], basis=r["basis"], rate=r["rate"], period=r.get("period"), source_ref=r.get("source_ref")))
    for loc in json.loads((DATA_DIR / "locations.json").read_text(encoding="utf-8"))["locations"]:
        session.add(LocationRow(name=loc["name"], latitude=loc["latitude"], longitude=loc["longitude"], default_utility=loc.get("default_utility")))
    with open(DATA_DIR / "pvgis_hourly_profiles_pkt.csv", newline="", encoding="utf-8") as f:
        rows = [SolarHourlyRow(city=r["city"], month=int(r["month"]), hour=int(r["hour_pkt"]), kw_per_kwp=float(r["mean_kw_per_kwp"])) for r in csv.DictReader(f)]
    session.add_all(rows)
    counts["solar_hourly"] = len(rows)
    with open(DATA_DIR / "pvgis_daily_energy_summary.csv", newline="", encoding="utf-8") as f:
        session.add_all(
            SolarDailyStatsRow(city=r["city"], month=int(r["month"]), mean_kwh_per_kwp_day=float(r["mean_kwh_per_kwp_day"]), p10=float(r["p10"]), p50=float(r["p50"]), p90=float(r["p90"]))
            for r in csv.DictReader(f)
        )
    for a in json.loads((DATA_DIR / "appliances.json").read_text(encoding="utf-8"))["appliances"]:
        session.add(ApplianceTypeRow(id=a["id"], name=a["name"], power_w=a["power_w"], power_min_w=a["power_min_w"], power_max_w=a["power_max_w"],
                                     role=a["role"], run=a["run"], aliases=a.get("aliases", []), source=a["source"]))
    session.commit()
    counts["appliance_type"] = len(session.scalars(select(ApplianceTypeRow.id)).all())
    return counts
