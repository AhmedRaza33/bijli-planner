import { describe, expect, it } from "vitest";
import type { Appliance, ApplianceType, Household } from "@/lib/api/types";
import legacy from "./__fixtures__/legacy";
import {
  NEW_OUTAGE,
  applianceFrom,
  householdFromFile,
  isAc,
  isMovable,
  isTou,
  mergeBills,
  monthlyUnits,
  newBillRow,
  newHousehold,
  newStorage,
  withBackup,
} from "./household";

const types = legacy.inputs.types as unknown as ApplianceType[];

describe("household helpers match the first website", () => {
  it("a new home", () => {
    expect(newHousehold()).toEqual(legacy.newHousehold);
  });

  it("adding appliances numbers repeated types the same way", () => {
    let list: Appliance[] = [];
    for (const c of legacy.applianceFrom) {
      if ("existing_full" in c) {
        expect(applianceFrom(types.find((t) => t.id === c.type_id)!, c.existing_full as unknown as Appliance[])).toEqual(c.result);
        continue;
      }
      expect(list.map((a) => a.key)).toEqual(c.existing);
      const made = applianceFrom(types.find((t) => t.id === c.type_id)!, list);
      expect(made).toEqual(c.result);
      list = [...list, made];
    }
  });

  it("monthly units before calibration", () => {
    const homes = legacy.inputs.homes as { name: string; appliances: Appliance[] }[];
    for (const c of legacy.monthlyUnits) {
      const home = homes.find((h) => h.name === c.home);
      if (!home) continue;
      expect(monthlyUnits(home.appliances, "summer")).toBe(c.summer);
      expect(monthlyUnits(home.appliances, "winter")).toBe(c.winter);
    }
    expect(monthlyUnits([], "summer")).toBe(0);
  });

  it("which appliances are ACs", () => {
    for (const c of legacy.isAc) expect(isAc({ type_id: c.type_id })).toBe(c.isAc);
  });
});

describe("setup screen defaults (from the first website's Setup.tsx)", () => {
  it("a new UPS or hybrid inverter", () => {
    expect(newStorage("ups")).toEqual({
      setup: "ups", chemistry: "lead_acid", capacity_kwh: 2.4, usable_fraction: null, round_trip_eff: null, inverter_eff: null,
      max_charge_kw: null, max_discharge_kw: null, idle_w: 40, reserve_kwh: 0, price_rs: null, cycle_life: null, grid_charging_allowed: true,
    });
    expect(newStorage("hybrid")).toMatchObject({ setup: "hybrid", chemistry: "lithium", capacity_kwh: 5 });
  });

  it("choosing no backup takes appliances off the backed-up circuit", () => {
    const home: Household = { ...newHousehold(), storage: newStorage("ups"), appliances: [{ ...applianceFrom(types[0], []), on_backup: true }] };
    expect(withBackup(home, "none")).toEqual({ storage: null, appliances: [{ ...home.appliances[0], on_backup: false }] });
    expect(withBackup(home, "hybrid")).toEqual({ storage: { ...home.storage!, setup: "hybrid" } });
    expect(withBackup(newHousehold(), "ups")).toEqual({ storage: newStorage("ups") });
  });

  it("new load-shedding hours", () => {
    expect(NEW_OUTAGE).toEqual({ start_hour: 20, end_hour: 21, days_per_week: 7 });
  });

  it("new bill rows go back one month at a time", () => {
    const today = new Date(2026, 0, 16);
    const first = newBillRow([], false, today);
    expect(first).toEqual({ year: 2025, month: 12, units: 200, peak_units: null, export_units: 0, mdi_kw: null, amount_rs: null });
    const second = newBillRow([{ ...first, units: 310 }], true, today);
    expect(second).toEqual({ year: 2025, month: 11, units: 310, peak_units: 40, export_units: 0, mdi_kw: null, amount_rs: null });
    expect(newBillRow([{ ...second, peak_units: 55 }], true, today).peak_units).toBe(55);
  });

  it("time of use from 5 kW, movable appliances", () => {
    expect(isTou(4.99)).toBe(false);
    expect(isTou(5)).toBe(true);
    expect(isMovable({ role: "flexible", run: "one_go" })).toBe(true);
    expect(isMovable({ role: "essential", run: "pausable" })).toBe(false);
    expect(isMovable({ role: "comfort", run: "fixed" })).toBe(false);
  });

  it("merging bills replaces a month already there", () => {
    const a = { year: 2026, month: 11, units: 100, peak_units: null, export_units: 0, mdi_kw: null, amount_rs: null };
    const b = { ...a, month: 12, units: 150 };
    const merged = mergeBills([a, b], [{ ...a, units: 120, amount_rs: 4000 }]);
    expect(merged.map((x) => [x.month, x.units])).toEqual([[12, 150], [11, 120]]);
  });

  it("opening a home from a file fills in missing fields", () => {
    expect(householdFromFile({ name: "Flat" })).toEqual({ ...newHousehold(), name: "Flat" });
    expect(() => householdFromFile([1, 2])).toThrow();
  });
});
