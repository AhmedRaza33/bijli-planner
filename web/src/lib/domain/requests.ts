// Request bodies the Quick bill and What-if screens send. Same defaults and rules as the first
// website (pages/QuickBill.tsx and pages/WhatIf.tsx), moved out of the components to be tested.

import type { Household } from "@/lib/api/types";
import { MONTHS_SHORT, num } from "./format";
import { isTou } from "./household";

// --- quick bill ------------------------------------------------------------------------------------

export interface QuickBillForm {
  utility: string;
  sanctioned_load_kw: number;
  phase: number;
  consumer_class: string;
  units: number;
  peak_units: number | null;
  export_units: number;
  export_mode: string;
  year: number;
  month: number;
  filer: boolean;
}

export function quickBillDefaults(household: Household | null, now: Date = new Date()): QuickBillForm {
  return {
    utility: household?.utility ?? "LESCO",
    sanctioned_load_kw: household?.sanctioned_load_kw ?? 3,
    phase: household?.phase ?? 1,
    consumer_class: "auto",
    units: 250,
    peak_units: null,
    export_units: 0,
    export_mode: "none",
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    filer: true,
  };
}

/** Peak units only go with time-of-use meters, and those can't be worked out without them. */
export function quickBillBody(form: QuickBillForm): Record<string, unknown> {
  return { ...form, peak_units: isTou(form.sanctioned_load_kw) ? form.peak_units : null };
}

export function quickBillReady(form: QuickBillForm): boolean {
  return !(isTou(form.sanctioned_load_kw) && form.peak_units == null);
}

// --- what-if ---------------------------------------------------------------------------------------

export type WhatIfKind = "panels" | "battery" | "inverter_ac" | "tariff";

export const WHATIF_KINDS: WhatIfKind[] = ["panels", "battery", "inverter_ac", "tariff"];

export const WHATIF_BLURB: Record<WhatIfKind, string> = {
  panels: "Add panels, and see what they save month by month.",
  battery: "Add a battery (or a bigger one) on a UPS or hybrid inverter.",
  inverter_ac: "Swap fixed-speed ACs for inverter models.",
  tariff: "Re-price the same plans under another tariff version.",
};

export interface WhatIfForms {
  panels: { add_kwp: number; export_mode: string; cost_rs: number | null };
  battery: { setup: string; chemistry: string; capacity_kwh: number; cost_rs: number | null };
  inverter_ac: { cost_rs: number | null };
  tariffId: string;
}

export function whatIfDefaults(): WhatIfForms {
  return {
    panels: { add_kwp: 3, export_mode: "net_billing", cost_rs: 330000 },
    battery: { setup: "hybrid", chemistry: "lithium", capacity_kwh: 5, cost_rs: 350000 },
    inverter_ac: { cost_rs: 180000 },
    tariffId: "",
  };
}

export function whatIfChange(kind: WhatIfKind, forms: WhatIfForms, firstTariffId: string | undefined): Record<string, unknown> {
  if (kind === "panels") return { kind, ...forms.panels };
  if (kind === "battery") return { kind, ...forms.battery };
  if (kind === "inverter_ac") return { kind, ...forms.inverter_ac };
  return { kind, tariff_id: forms.tariffId || firstTariffId };
}

export function whatIfRows(months: { year: number; month: number; before_rs: number; after_rs: number; saving_rs: number }[]) {
  return months.map((m) => ({ month: `${MONTHS_SHORT[m.month - 1]} ${String(m.year).slice(2)}`, before: m.before_rs, after: m.after_rs, saving: m.saving_rs }));
}

/** Rupee axis labels: 12k, 950. */
export function rupeeAxis(v: number): string {
  return Math.abs(v) >= 1000 ? `${num(v / 1000, 0)}k` : num(v, 0);
}
