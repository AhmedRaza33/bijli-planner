// What confirming a bill changes. Only values the person has seen and accepted are used, and the
// summary says, in words, every change that will be made before it's made.

import type { BillRecord, Household, Meta } from "@/lib/api/types";
import { MONTHS } from "@/lib/domain/format";
import { isTou, mergeBills, newHousehold } from "@/lib/domain/household";
import type { QuickBillForm } from "@/lib/domain/requests";
import type { BillValues, ImportMode } from "./checks";

/** For companies whose own city the planner has no weather for: the nearest city it has. */
const NEAREST_CITY: Record<string, string> = {
  GEPCO: "Lahore",
  FESCO: "Lahore",
  HESCO: "Karachi",
  SEPCO: "Multan",
  TESCO: "Peshawar",
  HAZECO: "Islamabad",
};

export function cityFor(utility: string, meta: Pick<Meta, "cities" | "locations">): { city: string; exact: boolean } | null {
  const own = meta.locations.find((l) => l.default_utility === utility);
  if (own) return { city: own.name, exact: true };
  const near = NEAREST_CITY[utility];
  return near && meta.cities.includes(near) ? { city: near, exact: false } : null;
}

const key = (r: { year: number; month: number }) => r.year * 12 + r.month;

/** Past-bill rows from the bill: its own month, then its history table. Newest first. */
export function billRows(v: BillValues, tou: boolean): BillRecord[] {
  const rows: BillRecord[] = [];
  const last = v.billMonth ? key(v.billMonth) : null;
  for (const h of v.history) {
    if (last != null && key(h) > last) continue;
    rows.push({ year: h.year, month: h.month, units: h.units, peak_units: null, export_units: 0, mdi_kw: null, amount_rs: h.amount });
  }
  if (v.billMonth && v.units != null) {
    const peak = tou && v.peakUnits != null && v.peakUnits <= v.units ? v.peakUnits : null;
    rows.push({ year: v.billMonth.year, month: v.billMonth.month, units: v.units, peak_units: peak, export_units: v.exportUnits ?? 0, mdi_kw: v.mdi, amount_rs: v.payable });
  }
  return mergeBills([], rows).slice(0, 12);
}

export interface Applied {
  household: Household;
  /** Every change, in words, shown before confirming. */
  changes: string[];
  /** Things the person should know or do next. */
  notes: string[];
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function monthsText(rows: BillRecord[]): string {
  if (!rows.length) return "";
  const newest = rows[0];
  const oldest = rows[rows.length - 1];
  const name = (r: BillRecord) => `${MONTHS[r.month - 1].slice(0, 3)} ${r.year}`;
  return rows.length === 1 ? name(newest) : `${name(oldest)} to ${name(newest)}`;
}

/** The home after confirming, for the three ways the setup uses a bill. */
export function applyToHome(mode: Exclude<ImportMode, "quick-bill">, v: BillValues, home: Household | null, meta: Pick<Meta, "cities" | "locations">): Applied {
  const changes: string[] = [];
  const notes: string[] = [];
  let next: Household = mode === "new-home" || !home ? newHousehold() : { ...home };

  if (mode !== "add-bills") {
    if (v.disco && v.disco !== next.utility) {
      next.utility = v.disco;
    }
    if (v.disco) changes.push(`Electricity company: ${v.disco}`);
    if (v.sanctionedLoad != null) {
      next.sanctioned_load_kw = v.sanctionedLoad;
      changes.push(`Sanctioned load: ${v.sanctionedLoad} kW${isTou(v.sanctionedLoad) ? " (a time-of-use connection)" : ""}`);
    }
    if (mode === "update-home" && v.disco) {
      const c = cityFor(v.disco, meta);
      if (c && c.city !== next.city) notes.push(`${v.disco} homes are closest to ${c.city} of the planner's cities, but this home is set to ${next.city}. If that's wrong, change the city in the connection step.`);
    }
    if (mode === "new-home" && v.disco) {
      const c = cityFor(v.disco, meta);
      if (c) {
        next.city = c.city;
        changes.push(`City: ${c.city}${c.exact ? "" : ", the nearest city the planner has weather for"}`);
        notes.push(c.exact ? `City set to ${c.city}, where ${v.disco} is based. Change it on the next step if you live elsewhere.` : `The planner has no weather for ${v.disco}'s own city, so it uses ${c.city}. Change it on the next step if another is closer.`);
      }
    }
    if (v.consumerClass && v.consumerClass !== next.consumer_class) {
      next.consumer_class = v.consumerClass;
      changes.push(`Consumer class: ${v.consumerClass}, as the bill charges it`);
    }
    if (v.tariffCategory && !/DOMESTIC|RESIDENTIAL/i.test(v.tariffCategory)) {
      notes.push(`This bill is for a ${v.tariffCategory.toLowerCase()} connection. The planner's rates are for homes, so its numbers won't match this bill.`);
    }
    const tvFee = v.charges.find((c) => c.key === "tv")?.amount ?? null;
    if (tvFee != null && tvFee > 0) {
      next.ptv_fee_rs = tvFee;
      changes.push(`TV fee: Rs ${tvFee} a month`);
    }
  }

  const rows = billRows(v, isTou(next.sanctioned_load_kw));
  if (rows.length) {
    const merged = mergeBills(mode === "new-home" ? [] : next.bills, rows).slice(0, 12);
    const replaced = mode === "new-home" ? 0 : rows.filter((r) => next.bills.some((b) => key(b) === key(r))).length;
    next = { ...next, bills: merged };
    changes.push(`Past bills: ${plural(rows.length, "month")} (${monthsText(rows)})${replaced ? `, replacing ${plural(replaced, "month")} already entered` : ""}`);
    if (isTou(next.sanctioned_load_kw) && rows.some((r) => r.peak_units == null)) {
      notes.push("Peak units aren't on the bill's history table. Add them on the past-bills step for a closer match, or leave them blank.");
    }
  }
  if ((v.exportUnits ?? 0) > 0 && next.pv_kwp === 0) notes.push("This bill shows units exported to the grid. Add your solar panels on the solar step.");
  if (mode !== "add-bills" && next.filer && v.charges.some((c) => c.key === "income_tax" && c.amount > 0)) {
    notes.push("This bill carries income tax, which home bills do when the account holder isn't on the tax filers' list. Check the filer setting on the connection step.");
  }

  return { household: next, changes, notes };
}

/** The quick bill check's form, from a bill: only what was read is filled in. */
export function quickBillFrom(v: BillValues, form: QuickBillForm): { form: QuickBillForm; filled: string[] } {
  const next = { ...form };
  const filled: string[] = [];
  if (v.disco) {
    next.utility = v.disco;
    filled.push("company");
  }
  if (v.sanctionedLoad != null) {
    next.sanctioned_load_kw = v.sanctionedLoad;
    filled.push("sanctioned load");
  }
  if (v.billMonth) {
    next.year = v.billMonth.year;
    next.month = v.billMonth.month;
    filled.push("month");
  }
  if (v.units != null) {
    next.units = v.units;
    filled.push("units");
  }
  if (isTou(next.sanctioned_load_kw)) {
    next.peak_units = v.peakUnits != null && (v.units == null || v.peakUnits <= v.units) ? v.peakUnits : null;
    if (next.peak_units != null) filled.push("peak units");
  } else {
    next.peak_units = null;
  }
  if (v.exportUnits != null) {
    next.export_units = v.exportUnits;
    filled.push("units exported");
  }
  if (v.consumerClass) {
    next.consumer_class = v.consumerClass;
    filled.push("consumer class");
  }
  return { form: next, filled };
}
