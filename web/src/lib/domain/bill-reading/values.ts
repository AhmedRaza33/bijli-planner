// The editable values a review starts from: the reading's values, with nothing added.

import type { BillValues } from "./checks";
import { missing, type BillReading, type FieldKey } from "./types";

export const VALUE_KEYS = [
  "disco",
  "reference",
  "consumerId",
  "tariff",
  "sanctionedLoad",
  "billMonth",
  "units",
  "peakUnits",
  "offpeakUnits",
  "exportUnits",
  "previousReading",
  "presentReading",
  "multiplier",
  "mdi",
  "monthlyAverage",
  "variableCharges",
  "fixedCharges",
  "unitRate",
  "payable",
  "dueDate",
  "consumerClass",
  "tariffCategory",
  "readingDate",
  "issueDate",
  "payableAfter",
  "billStatus",
] as const satisfies readonly FieldKey[];

export function valuesFrom(reading: BillReading): BillValues {
  const v = Object.fromEntries(VALUE_KEYS.map((k) => [k, reading[k].value])) as Omit<BillValues, "charges" | "history">;
  return {
    ...v,
    charges: reading.charges.map(({ key, label, amount }) => ({ key, label, amount })),
    history: reading.history.map((h) => ({ ...h })),
  };
}

/** A reading with nothing found: for filling the form in by hand. */
export function emptyReading(): BillReading {
  const fields = Object.fromEntries(VALUE_KEYS.map((k) => [k, missing()])) as unknown as Omit<BillReading, "charges" | "history" | "layout">;
  return { ...fields, charges: [], history: [] } as BillReading;
}

export function emptyValues(): BillValues {
  return {
    disco: null,
    reference: null,
    consumerId: null,
    tariff: null,
    sanctionedLoad: null,
    billMonth: null,
    units: null,
    peakUnits: null,
    offpeakUnits: null,
    exportUnits: null,
    previousReading: null,
    presentReading: null,
    multiplier: null,
    mdi: null,
    monthlyAverage: null,
    variableCharges: null,
    fixedCharges: null,
    unitRate: null,
    payable: null,
    dueDate: null,
    consumerClass: null,
    tariffCategory: null,
    readingDate: null,
    issueDate: null,
    payableAfter: null,
    billStatus: null,
    charges: [],
    history: [],
  };
}

/** The last bill confirmed, kept in this browser. Reference number and consumer ID are left out. */
export interface LastBill {
  savedAt: string;
  values: BillValues;
}

export function lastBillFrom(values: BillValues, now: Date = new Date()): LastBill {
  return { savedAt: now.toISOString(), values: { ...values, reference: null, consumerId: null } };
}
