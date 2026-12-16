"""Saved homes and plan runs, on the database in bijli.db.

The API is the MVP's (save, list, load, delete households; save and list
runs), now over normalized tables: each appliance, bill, outage window and
the battery are rows of their own, and every run keeps its slots, schedule
and both bill estimates with the tariff version it used, so any result can
be reproduced. Homes are grouped by owner: "local" for the desktop app, a
random id per browser for the website.

Homes saved by the MVP (a JSON blob per home in local_data/bijli.sqlite3)
are copied in the first time the new database is opened.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from sqlalchemy import func, select

from .db import (
    BillEstimateRow,
    BillRecordRow,
    HouseholdApplianceRow,
    HouseholdRow,
    OptimizationRunRow,
    OutageWindowRow,
    ScheduleItemRow,
    SlotResultRow,
    StorageSystemRow,
    make_engine,
    session_factory,
)
from .models.household import Appliance, BillRecord, Household, OutageWindow, StorageSystem
from .tariffs import repository

SCALARS = (
    "name", "utility", "city", "sanctioned_load_kw", "phase", "consumer_class", "export_mode", "pv_kwp", "extra_loss_pct",
    "import_limit_kw", "filer", "fca_rs_per_kwh", "electricity_duty_pct", "ptv_fee_rs", "ac_set_c", "ac_min_c", "comfort_point_rs",
)
APPLIANCE_FIELDS = (
    "key", "type_id", "name", "quantity", "power_w", "hours_summer", "hours_winter", "days_per_week", "role", "run",
    "usual_start", "window_start", "window_end", "on_backup", "min_run_minutes", "precool",
)
STORAGE_FIELDS = (
    "setup", "chemistry", "capacity_kwh", "usable_fraction", "round_trip_eff", "inverter_eff", "max_charge_kw", "max_discharge_kw",
    "idle_w", "reserve_kwh", "price_rs", "cycle_life", "grid_charging_allowed",
)
MVP_FILE = "bijli.sqlite3"


def _url(path_or_url: Path | str | None) -> str | None:
    if path_or_url is None:
        return None
    text = str(path_or_url)
    return text if "://" in text else f"sqlite:///{Path(text).as_posix()}"


def to_row(home: Household, row: HouseholdRow) -> HouseholdRow:
    for name in SCALARS:
        setattr(row, name, getattr(home, name))
    row.appliances = [HouseholdApplianceRow(position=i, **{f: getattr(a, f) for f in APPLIANCE_FIELDS}) for i, a in enumerate(home.appliances)]
    row.bills = [BillRecordRow(**b.__dict__) for b in home.bills]
    row.outages = [OutageWindowRow(**w.__dict__) for w in home.outages]
    row.storage = StorageSystemRow(**{f: getattr(home.storage, f) for f in STORAGE_FIELDS}) if home.storage else None
    return row


def from_row(row: HouseholdRow) -> Household:
    return Household(
        **{name: getattr(row, name) for name in SCALARS},
        appliances=[Appliance(**{f: getattr(a, f) for f in APPLIANCE_FIELDS}) for a in row.appliances],
        bills=[BillRecord(b.year, b.month, b.units, b.peak_units, b.export_units, b.mdi_kw, b.amount_rs) for b in row.bills],
        storage=StorageSystem(**{f: getattr(row.storage, f) for f in STORAGE_FIELDS}) if row.storage else None,
        outages=[OutageWindow(w.start_hour, w.end_hour, w.days_per_week) for w in row.outages],
    )


class Store:
    def __init__(self, path: Path | str | None = None, owner: str = "local"):
        self.engine = make_engine(_url(path))
        self.Session = session_factory(self.engine)
        self.owner = owner
        if path is None:
            self._import_mvp(repository.local_dir() / MVP_FILE)

    def close(self) -> None:
        self.engine.dispose()

    def for_owner(self, owner: str) -> Store:
        """The same database, seen by another owner (a browser's random id)."""
        other = object.__new__(Store)
        other.engine, other.Session, other.owner = self.engine, self.Session, owner
        return other

    # --- households
    def save_household(self, home: Household) -> int:
        """Insert or update a household by name (per owner); returns its id."""
        with self.Session.begin() as s:
            row = s.scalar(select(HouseholdRow).where(HouseholdRow.owner == self.owner, HouseholdRow.name == home.name))
            if row is None:
                row = HouseholdRow(owner=self.owner)
                s.add(row)
            to_row(home, row)
            s.flush()
            return row.id

    def list_households(self) -> list[dict]:
        with self.Session() as s:
            rows = s.execute(
                select(HouseholdRow.id, HouseholdRow.name, HouseholdRow.city, HouseholdRow.updated_at)
                .where(HouseholdRow.owner == self.owner)
                .order_by(HouseholdRow.updated_at.desc(), HouseholdRow.id.desc())
            ).all()
            return [{"id": r.id, "name": r.name, "city": r.city, "updated_at": r.updated_at.isoformat(timespec="seconds")} for r in rows]

    def _get(self, s, household_id: int) -> HouseholdRow:
        row = s.get(HouseholdRow, household_id)
        if row is None or row.owner != self.owner:
            raise KeyError(household_id)
        return row

    def load_household(self, household_id: int) -> Household:
        with self.Session() as s:
            return from_row(self._get(s, household_id))

    def delete_household(self, household_id: int) -> None:
        with self.Session.begin() as s:
            s.delete(self._get(s, household_id))

    # --- runs
    def save_run(self, household_id: int | None, plan, home: Household) -> int:
        """Store one optimizer run with its slots, schedule and both bills."""
        f = plan.plan_flows
        marginal = plan.marginal_value
        with self.Session.begin() as s:
            if household_id is not None:
                self._get(s, household_id)
            run = OptimizationRunRow(
                household_id=household_id,
                year=plan.year,
                month=plan.month,
                slot_minutes=plan.slot_minutes,
                scenario=plan.scenario,
                tariff_version_id=plan.tariff.id,
                export_basis=plan.prices.export_basis,
                algorithm=plan.schedule.method,
                status=plan.schedule.status,
                cost_rs=f.cost_rs,
                baseline_cost_rs=plan.baseline_flows.cost_rs,
                objective_rs=plan.objective_plan,
                solve_ms=plan.schedule.solve_ms,
                inputs=json.loads(home.to_json()),
            )
            for t in range(len(f.solar_kw)):
                run.slots.append(
                    SlotResultRow(
                        slot=t, solar_kw=float(f.solar_kw[t]), load_kw=float(f.load_kw[t]), import_kw=float(f.import_kw[t]),
                        export_kw=float(f.export_kw[t]), charge_kw=float(f.charge_kw[t]), discharge_kw=float(f.discharge_kw[t]),
                        battery_kwh=None if f.battery_kwh is None else float(f.battery_kwh[t + 1]), price=float(f.import_price[t]),
                        marginal_value=None if marginal is None else float(marginal[t]),
                    )
                )
            for i in plan.items:
                run.items.append(ScheduleItemRow(appliance_key=i.key, start_slot=i.first_slot, planned=i.planned_text, energy_kwh=i.energy_kwh, saving_rs=i.saving_rs, reason=i.reason))
            for kind, bill in (("current_habits", plan.bill_baseline), ("plan", plan.bill_plan)):
                run.bills.append(
                    BillEstimateRow(kind=kind, units=bill.billed_units, energy_rs=bill.energy_charges, fixed_rs=bill.fixed_charges,
                                    adjustments_rs=bill.adjustments, taxes_rs=bill.taxes, payable_rs=bill.payable, export_credit_rs=bill.export_credit)
                )
            s.add(run)
            s.flush()
            return run.id

    def list_runs(self, household_id: int) -> list[dict]:
        with self.Session() as s:
            self._get(s, household_id)
            runs = s.scalars(select(OptimizationRunRow).where(OptimizationRunRow.household_id == household_id).order_by(OptimizationRunRow.id.desc())).all()
            out = []
            for r in runs:
                bills = {b.kind: b.payable_rs - b.export_credit_rs for b in r.bills}
                out.append({
                    "id": r.id, "created_at": r.created_at.isoformat(timespec="seconds"), "year": r.year, "month": r.month,
                    "scenario": r.scenario, "algorithm": r.algorithm, "status": r.status, "tariff_version_id": r.tariff_version_id,
                    "slot_minutes": r.slot_minutes, "baseline_cost_rs": r.baseline_cost_rs, "cost_rs": r.cost_rs, "solve_ms": r.solve_ms,
                    "bill_habits": bills.get("current_habits"), "bill_plan": bills.get("plan"),
                })
            return out

    def count(self) -> int:
        with self.Session() as s:
            return s.scalar(select(func.count()).select_from(HouseholdRow)) or 0

    def _import_mvp(self, old: Path) -> None:
        """Copy homes saved by the MVP's JSON-blob store, once, into an empty database."""
        if not old.exists() or self.count() > 0:
            return
        try:
            with sqlite3.connect(old) as db:
                rows = db.execute("SELECT data_json FROM household").fetchall()
        except sqlite3.Error:
            return
        for (data,) in rows:
            try:
                self.save_household(Household.from_json(data))
            except (TypeError, ValueError, KeyError):
                continue
