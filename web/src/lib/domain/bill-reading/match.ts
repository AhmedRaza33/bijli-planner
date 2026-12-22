// Matching the planner's bill to a real one. The notified rates cover energy, fixed charges and the
// quarterly adjustment, but a bill also carries the month's fuel adjustment, duty and fees, which
// change every month. The difference, per unit, is learnt from the bill the person uploads and kept
// as the home's "fuel and other adjustments", so estimates start from what the bill really charged.

import type { BillValues } from "./checks";
import { isTou } from "../household";

/** Charges that belong to earlier months, not to this bill's units. */
export const NOT_THIS_MONTH = new Set(["arrears", "installment", "deferred", "late_surcharge"]);

/** Most the learnt adjustment may be, either way (the settings field's own limits). */
export const MATCH_LIMIT = 20;

/** The bill-check request for a bill's own units, or null if the bill lacks what it needs. */
export function billCheckBody(v: BillValues, fca: number | null = null): Record<string, unknown> | null {
  const tou = v.sanctionedLoad != null && isTou(v.sanctionedLoad);
  if (!v.disco || v.sanctionedLoad == null || v.units == null || !v.billMonth || v.payable == null) return null;
  if (v.billMonth.year < 2026 || (tou && v.peakUnits == null) || (v.exportUnits ?? 0) > 0) return null;
  return {
    utility: v.disco,
    consumer_class: v.consumerClass ?? "auto",
    sanctioned_load_kw: v.sanctionedLoad,
    phase: 1,
    units: v.units,
    peak_units: tou ? v.peakUnits : null,
    export_units: 0,
    export_mode: "none",
    year: v.billMonth.year,
    month: v.billMonth.month,
    filer: !v.charges.some((c) => c.key === "income_tax" && c.amount > 0),
    fca_rs_per_kwh: fca,
  };
}

/** What the bill charged for its own units: the amount payable less arrears and instalments. */
export function billedForUnits(v: BillValues): { billed: number; leftOut: boolean } | null {
  if (v.payable == null) return null;
  const extra = v.charges.filter((c) => NOT_THIS_MONTH.has(c.key)).reduce((sum, c) => sum + c.amount, 0);
  return { billed: v.payable - extra, leftOut: extra !== 0 };
}

/**
 * The per-unit adjustment at which the planner's bill equals the real one. The planner's bill is
 * linear in the adjustment (it is charged per unit and taxed at a flat rate), so two estimates, at
 * 0 and at 1 Rs a unit, give it exactly. Null when it would be out of range or makes no difference.
 */
export function matchingAdjustment(atZero: number, atOne: number, billed: number): number | null {
  const perRupee = atOne - atZero;
  if (!(perRupee > 0)) return null;
  const x = (billed - atZero) / perRupee;
  if (!Number.isFinite(x) || Math.abs(x) > MATCH_LIMIT || Math.abs(x) < 0.01) return null;
  return Math.round(x * 100) / 100;
}
