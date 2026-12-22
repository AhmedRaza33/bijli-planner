// Household defaults and helpers. Everything here was in the first website, either in lib.ts or
// inline in the setup screens; household.test.ts pins the values to what the old code produced.

import type { Appliance, ApplianceType, BillRecord, Household, OutageWindow, Role, RunMode, StorageSystem } from "@/lib/api/types";

export const DAYS_PER_MONTH = 30.4;

/** Sanctioned load at which the tariff puts a home on a time-of-use meter (5 kW in SRO 279(I)/2026). */
export const TOU_MIN_KW = 5;

export function newHousehold(): Household {
  return {
    name: "My home",
    utility: "LESCO",
    city: "Lahore",
    sanctioned_load_kw: 3,
    phase: 1,
    consumer_class: "auto",
    export_mode: "none",
    pv_kwp: 0,
    extra_loss_pct: 0,
    import_limit_kw: null,
    filer: true,
    fca_rs_per_kwh: null,
    electricity_duty_pct: null,
    ptv_fee_rs: 0,
    appliances: [],
    bills: [],
    storage: null,
    outages: [],
    ac_set_c: 26,
    ac_min_c: 22,
    comfort_point_rs: 100,
  };
}

export function applianceFrom(type: ApplianceType, existing: Appliance[]): Appliance {
  const keys = new Set(existing.map((a) => a.key));
  let key = type.id;
  for (let i = 2; keys.has(key); i++) key = `${type.id}_${i}`;
  const count = existing.filter((a) => a.type_id === type.id).length;
  return {
    key,
    name: count ? `${type.name} ${count + 1}` : type.name,
    quantity: 1,
    power_w: type.power_w,
    hours_summer: type.hours_summer,
    hours_winter: type.hours_winter,
    days_per_week: type.days_per_week,
    role: type.role,
    run: type.run,
    usual_start: type.usual_start,
    window_start: type.window_start,
    window_end: type.window_end,
    type_id: type.id,
    on_backup: false,
    min_run_minutes: type.min_run_minutes,
    precool: false,
  };
}

/** Units a month from the appliance list alone, before calibration to past bills. */
export function monthlyUnits(appliances: Appliance[], season: "summer" | "winter"): number {
  return appliances.reduce((sum, a) => {
    const hours = season === "summer" ? a.hours_summer : a.hours_winter;
    return sum + (a.quantity * a.power_w * hours * (a.days_per_week / 7) * DAYS_PER_MONTH) / 1000;
  }, 0);
}

/** April to October, as the engine counts summer (bijli.models.household.SUMMER_MONTHS). */
export function seasonOf(month: number): "summer" | "winter" {
  return month >= 4 && month <= 10 ? "summer" : "winter";
}

/** Average units a month on the bills of one season, or null without any. */
export function billedUnits(bills: BillRecord[], season: "summer" | "winter"): number | null {
  const rows = bills.filter((b) => seasonOf(b.month) === season && b.units > 0);
  return rows.length ? rows.reduce((sum, b) => sum + b.units, 0) / rows.length : null;
}

export const MATCH_LABEL: Record<"close" | "high" | "low", string> = { close: "Close to your bills", high: "Higher than your bills", low: "Lower than your bills" };

export function isAc(a: Pick<Appliance, "type_id">): boolean {
  return (a.type_id ?? "").startsWith("ac_");
}

export function hasFixedSpeedAc(home: Household): boolean {
  return home.appliances.some((a) => (a.type_id ?? "").startsWith("ac_non_inverter_"));
}

/** Only flexible appliances that pause or run in one go are moved by the plan. */
export function isMovable(a: Pick<Appliance, "role" | "run">): boolean {
  return a.role !== "essential" && a.run !== "fixed";
}

export function isTou(sanctionedLoadKw: number): boolean {
  return sanctionedLoadKw >= TOU_MIN_KW;
}

export function exportsSolar(home: Household): boolean {
  return home.export_mode !== "none" && home.pv_kwp > 0;
}

/** A new UPS or hybrid inverter with the defaults the setup screen used. */
export function newStorage(setup: "ups" | "hybrid"): StorageSystem {
  return {
    setup,
    chemistry: setup === "ups" ? "lead_acid" : "lithium",
    capacity_kwh: setup === "ups" ? 2.4 : 5,
    usable_fraction: null,
    round_trip_eff: null,
    inverter_eff: null,
    max_charge_kw: null,
    max_discharge_kw: null,
    idle_w: 40,
    reserve_kwh: 0,
    price_rs: null,
    cycle_life: null,
    grid_charging_allowed: true,
  };
}

/** Choosing a backup: none clears the battery and takes every appliance off the backed-up circuit. */
export function withBackup(home: Household, choice: "none" | "ups" | "hybrid"): Partial<Household> {
  if (choice === "none") return { storage: null, appliances: home.appliances.map((a) => ({ ...a, on_backup: false })) };
  return { storage: home.storage ? { ...home.storage, setup: choice } : newStorage(choice) };
}

export const NEW_OUTAGE: OutageWindow = { start_hour: 20, end_hour: 21, days_per_week: 7 };

export function previousMonth(year: number, month: number): [number, number] {
  return month === 1 ? [year - 1, 12] : [year, month - 1];
}

/** The next row the bills step adds: the month before the last row (or before this month), copying its units. */
export function newBillRow(bills: BillRecord[], tou: boolean, today: Date = new Date()): BillRecord {
  const last = bills[bills.length - 1];
  const [year, month] = last ? previousMonth(last.year, last.month) : previousMonth(today.getFullYear(), today.getMonth() + 1);
  return { year, month, units: last?.units ?? 200, peak_units: tou ? (last?.peak_units ?? 40) : null, export_units: 0, mdi_kw: null, amount_rs: null };
}

/** Put bills in, replacing any month that is already there; newest first, like a bill's history table. */
export function mergeBills(existing: BillRecord[], incoming: BillRecord[]): BillRecord[] {
  const byMonth = new Map(existing.map((b) => [b.year * 12 + b.month, b]));
  for (const b of incoming) byMonth.set(b.year * 12 + b.month, b);
  return [...byMonth.values()].sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month));
}

export const CLASS_HELP: Record<string, string> = {
  auto: "Automatic",
  lifeline: "Lifeline (up to 100 units)",
  protected: "Protected (200 units or less)",
  unprotected: "Unprotected",
  prepaid: "Prepaid meter",
};

export const ROLE_LABEL: Record<Role, string> = { essential: "Essential", flexible: "Flexible", comfort: "Comfort" };
export const ROLE_HELP: Record<Role, string> = {
  essential: "Runs exactly when you said.",
  flexible: "Can move within the hours you allow.",
  comfort: "Cooling or heating; can pre-cool, never warmer than usual.",
};
export const RUN_LABEL: Record<RunMode, string> = { fixed: "Usual time", pausable: "In pieces", one_go: "In one go" };
export const RUN_HELP: Record<RunMode, string> = {
  fixed: "Runs at its usual time.",
  pausable: "Can stop and restart, like a water motor.",
  one_go: "Once started, runs to the end, like a washing machine.",
};

export const EXPORT_LABEL: Record<string, string> = { none: "No agreement", net_billing: "Net billing", net_metering: "Net metering" };

/** Merge a home read from a file over the defaults, as the first website's "Open a file" did. */
export function householdFromFile(data: unknown): Household {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("That file doesn't hold a home.");
  return { ...newHousehold(), ...(data as Partial<Household>) };
}
