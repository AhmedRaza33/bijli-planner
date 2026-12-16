// Formatting, browser storage and household helpers shared by every screen.

import type { Appliance, ApplianceType, Household } from "./types";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const SUMMER_MONTHS = new Set([4, 5, 6, 7, 8, 9, 10]);

export function rs(x: number | null | undefined, digits = 0): string {
  if (x == null || !Number.isFinite(x)) return "–";
  const text = Math.abs(x).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
  return `${x < 0 ? "−" : ""}Rs ${text}`;
}

export function num(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return "–";
  return x.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function fixed(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return "–";
  return x.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function hourLabel(h: number): string {
  const whole = Math.floor(h);
  const minutes = Math.round((h - whole) * 60);
  return `${String(whole % 24).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function monthYear(year: number, month: number): string {
  return `${MONTHS[month - 1]} ${year}`;
}

export function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const CLASS_LABEL: Record<string, string> = {
  tou: "time of use",
  lifeline: "lifeline",
  protected: "protected",
  unprotected: "unprotected",
  prepaid: "prepaid",
};

export function cap(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

// --- browser storage --------------------------------------------------------------------------

export function load<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the app still works for this visit
  }
}

function randomId(): string {
  const c: Crypto | undefined = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A random id this browser keeps; the server files saved homes under it. */
export function clientId(): string {
  let id = localStorage.getItem("bijli.client");
  if (!id) {
    id = randomId();
    localStorage.setItem("bijli.client", id);
  }
  return id;
}

// --- households -------------------------------------------------------------------------------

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

export const DAYS_PER_MONTH = 30.4;

/** Units a month from the appliance list alone, before calibration to past bills. */
export function monthlyUnits(appliances: Appliance[], season: "summer" | "winter"): number {
  return appliances.reduce((sum, a) => {
    const hours = season === "summer" ? a.hours_summer : a.hours_winter;
    return sum + (a.quantity * a.power_w * hours * (a.days_per_week / 7) * DAYS_PER_MONTH) / 1000;
  }, 0);
}

export function isAc(a: Appliance): boolean {
  return (a.type_id ?? "").startsWith("ac_");
}

export function downloadJson(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
