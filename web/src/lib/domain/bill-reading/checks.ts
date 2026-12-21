// Cross-checks on a bill as read: do the meter readings give the printed units, do peak and
// off-peak add up, is the month plausible, does the history run month after month. They don't
// change anything; they tell the person what to look at before confirming.

import { MONTHS } from "@/lib/domain/format";
import type { HistoryRow, MonthYear } from "./types";

export interface ChargeValue {
  key: string;
  label: string;
  amount: number;
}

export interface Check {
  key: string;
  status: "ok" | "warn" | "info";
  text: string;
}

/** The values a person confirms: what was read, after their corrections. */
export interface BillValues {
  disco: string | null;
  reference: string | null;
  consumerId: string | null;
  tariff: string | null;
  sanctionedLoad: number | null;
  billMonth: MonthYear | null;
  units: number | null;
  peakUnits: number | null;
  offpeakUnits: number | null;
  exportUnits: number | null;
  previousReading: number | null;
  presentReading: number | null;
  multiplier: number | null;
  mdi: number | null;
  monthlyAverage: number | null;
  variableCharges: number | null;
  fixedCharges: number | null;
  unitRate: number | null;
  payable: number | null;
  dueDate: string | null;
  consumerClass: string | null;
  tariffCategory: string | null;
  readingDate: string | null;
  issueDate: string | null;
  payableAfter: number | null;
  billStatus: string | null;
  charges: ChargeValue[];
  history: HistoryRow[];
}

const monthIndex = (m: MonthYear) => m.year * 12 + (m.month - 1);
const label = (m: MonthYear) => `${MONTHS[m.month - 1]} ${m.year}`;

export function billChecks(v: BillValues, now: Date = new Date()): Check[] {
  const out: Check[] = [];

  if (v.previousReading != null && v.presentReading != null) {
    const mf = v.multiplier ?? 1;
    const fromReadings = (v.presentReading - v.previousReading) * mf;
    if (v.presentReading < v.previousReading) {
      out.push({ key: "readings", status: "warn", text: "The present reading is lower than the previous one: a new meter, or a misread number. Check both readings." });
    } else if (v.units != null) {
      const close = Math.abs(fromReadings - v.units) <= Math.max(1, v.units * 0.01);
      out.push(
        close
          ? { key: "readings", status: "ok", text: `The meter readings give the same units: (${v.presentReading} − ${v.previousReading})${mf !== 1 ? ` × ${mf}` : ""} = ${Math.round(fromReadings)}.` }
          : {
              key: "readings",
              status: "warn",
              text: `The meter readings give ${Math.round(fromReadings)} units${v.multiplier == null ? " (with a multiplying factor of 1)" : ""}, but the units read are ${v.units}. Check the readings and the units.`,
            },
      );
    }
  }

  if (v.peakUnits != null && v.offpeakUnits != null && v.units != null) {
    const sum = v.peakUnits + v.offpeakUnits;
    out.push(
      Math.abs(sum - v.units) <= 1
        ? { key: "tou", status: "ok", text: `Peak and off-peak units add up to the total (${sum}).` }
        : { key: "tou", status: "warn", text: `Peak and off-peak units add up to ${sum}, not ${v.units}. Check all three.` },
    );
  }

  if (v.billMonth) {
    const ahead = monthIndex(v.billMonth) - (now.getFullYear() * 12 + now.getMonth());
    if (ahead > 1) out.push({ key: "month", status: "warn", text: `The bill month reads as ${label(v.billMonth)}, which hasn't come yet. Check the month and year.` });
    else if (ahead < -24) out.push({ key: "month", status: "info", text: `This bill is for ${label(v.billMonth)}, more than two years ago.` });
  }

  if (v.units != null && v.sanctionedLoad != null && v.units > v.sanctionedLoad * 24 * 31) {
    out.push({ key: "load", status: "warn", text: `${v.units} units is more than a ${v.sanctionedLoad} kW connection can draw in a month. Check the units and the sanctioned load.` });
  }

  if (v.history.length >= 2) {
    const sorted = [...v.history].sort((a, b) => monthIndex(b) - monthIndex(a));
    const gaps = sorted.slice(1).filter((r, i) => monthIndex(sorted[i]) - monthIndex(r) !== 1).length;
    out.push(
      gaps === 0
        ? { key: "history", status: "ok", text: `${v.history.length} months of history, one after another.` }
        : { key: "history", status: "info", text: `The history has ${gaps} gap${gaps === 1 ? "" : "s"} between months. Months that are missing are simply left out.` },
    );
    if (v.billMonth && sorted.some((r) => monthIndex(r) > monthIndex(v.billMonth!))) {
      out.push({ key: "history-month", status: "warn", text: "Some history months come after the bill month. Check the bill month." });
    }
  }

  return out;
}

/** What has to be there before the values can be used, for each way of using them. */
export type ImportMode = "new-home" | "update-home" | "add-bills" | "quick-bill";

export function missingForMode(v: BillValues, mode: ImportMode): string[] {
  const need: string[] = [];
  if (mode !== "add-bills") {
    if (!v.disco) need.push("the electricity company");
    if (v.sanctionedLoad == null) need.push("the sanctioned load");
  }
  if (mode === "quick-bill") {
    if (!v.billMonth) need.push("the bill month");
    if (v.units == null) need.push("the units");
  }
  if (mode === "add-bills" && !(v.billMonth && v.units != null) && v.history.length === 0) need.push("the bill month and units, or the history table");
  if (v.units != null && !v.billMonth && mode !== "quick-bill") need.push("the bill month (the units need a month to go with)");
  return need;
}
