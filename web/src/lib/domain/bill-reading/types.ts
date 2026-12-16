// What reading a bill produces. Every field says where its value came from, so nothing read from a
// bill is ever used without the person seeing how sure the reading was.

/** A word on a page, with its box: x and y are the top-left corner, in the page's own units. */
export interface Token {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  page: number;
  /** How sure the text recogniser was, 0 to 1 (PDF text is certain and has none). */
  conf?: number;
}

/** extracted: printed on the bill. calculated: worked out from other values. missing: not found. */
export type Source = "extracted" | "calculated" | "missing";

export interface Field<T> {
  value: T | null;
  /** The text as it was read, when it was read from the bill. */
  raw: string | null;
  source: Source;
  /** 0 to 1. Below CHECK_BELOW the value is shown with "check this". */
  confidence: number;
  note: string | null;
}

export const CHECK_BELOW = 0.75;

export interface MonthYear {
  year: number;
  month: number;
}

export interface Charge {
  key: string;
  label: string;
  amount: number;
  raw: string;
  confidence: number;
}

export interface HistoryRow extends MonthYear {
  units: number;
  amount: number | null;
  raw: string;
}

export interface BillReading {
  disco: Field<string>;
  reference: Field<string>;
  consumerId: Field<string>;
  tariff: Field<string>;
  sanctionedLoad: Field<number>;
  billMonth: Field<MonthYear>;
  units: Field<number>;
  peakUnits: Field<number>;
  offpeakUnits: Field<number>;
  exportUnits: Field<number>;
  previousReading: Field<number>;
  presentReading: Field<number>;
  multiplier: Field<number>;
  /** Maximum demand on the meter, kW (time-of-use meters). */
  mdi: Field<number>;
  monthlyAverage: Field<number>;
  variableCharges: Field<number>;
  fixedCharges: Field<number>;
  unitRate: Field<number>;
  payable: Field<number>;
  dueDate: Field<string>;
  charges: Charge[];
  history: HistoryRow[];
}

export type FieldKey = { [K in keyof BillReading]: BillReading[K] extends Field<unknown> ? K : never }[keyof BillReading];

export function missing<T>(note: string | null = null): Field<T> {
  return { value: null, raw: null, source: "missing", confidence: 0, note };
}
