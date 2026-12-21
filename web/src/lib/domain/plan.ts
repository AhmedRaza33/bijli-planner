// What the Plan and Bill screens derive from the planner's answer. The rules are the first website's
// (pages/Plan.tsx and pages/Bill.tsx), moved out of the components so they can be tested.

import type { ActionItem, Appliance, Bill, PlanResponse, PlanSettings, ScheduleItem } from "@/lib/api/types";

export const SCENARIO_SHORT: Record<string, string> = { typical: "Typical", clear: "Clear", bad: "Hazy" };

export const PART_LABEL: Record<string, string> = {
  money: "Electricity cost",
  shift: "Moving appliances from their usual time",
  wear: "Battery wear",
  demand: "Demand charge",
  unserved: "Backup circuit left without power",
  reserve: "Going below the battery reserve",
  comfort: "Comfort",
};

export function defaultSettings(now: Date = new Date()): PlanSettings {
  return { year: now.getFullYear(), month: now.getMonth() + 1, scenario: "typical", method: "milp", slotMinutes: 60, outageDay: true };
}

/** Years the month picker offers: last year, this year and next, from 2026 (the first tariff on file). */
export function planYears(now: Date = new Date()): number[] {
  const y = now.getFullYear();
  return [y - 1, y, y + 1].filter((year) => year >= 2026);
}

export type TodayEntry =
  | { id: string; slot: number; kind: "item"; item: ScheduleItem }
  | { id: string; slot: number; kind: "action"; action: ActionItem };

/** Moved appliances and battery or cooling actions, in time order. Ids match the first website's done ticks. */
export function todayEntries(plan: PlanResponse): TodayEntry[] {
  const moved = plan.items.filter((i) => i.moved);
  const entries: TodayEntry[] = [
    ...moved.map((item) => ({ id: `item:${item.key}`, slot: item.first_slot ?? 0, kind: "item" as const, item })),
    ...plan.actions.map((action) => ({ id: `action:${action.kind}:${action.when}`, slot: action.first_slot, kind: "action" as const, action })),
  ];
  // Array.prototype.sort is stable, so equal slots keep items before actions, as before.
  return entries.sort((a, b) => a.slot - b.slot);
}

export function usualItems(plan: PlanResponse): ScheduleItem[] {
  return plan.items.filter((i) => !i.moved);
}

/** Parts of the objective that matter on either side, in the planner's order. */
export function objectiveParts(plan: PlanResponse): { key: string; label: string; plan: number; habits: number }[] {
  return Object.keys(plan.objective.plan)
    .filter((k) => Math.abs(plan.objective.plan[k]) > 0.005 || Math.abs(plan.objective.habits[k]) > 0.005)
    .map((k) => ({ key: k, label: PART_LABEL[k] ?? k, plan: plan.objective.plan[k], habits: plan.objective.habits[k] }));
}

export function problemSize(plan: PlanResponse): string {
  return Object.entries(plan.meta.stats)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ");
}

// --- the bill --------------------------------------------------------------------------------------

export const BILL_GROUPS: [string, string][] = [
  ["energy", "Energy charges"],
  ["fixed", "Fixed charges"],
  ["adjustment", "Adjustments"],
  ["tax", "Taxes and duties"],
];

export function byGroup(bill: Bill, group: string): number {
  return bill.lines.filter((l) => l.group === group).reduce((sum, l) => sum + l.amount, 0);
}

export interface CompareRow {
  label: string;
  habits: number;
  plan: number;
  total?: boolean;
}

/** The side-by-side bill: groups that are not zero, payable, export credit if any, and what you pay. */
export function compareRows(habits: Bill, planned: Bill): CompareRow[] {
  return [
    ...BILL_GROUPS.map(([key, label]) => ({ label, habits: byGroup(habits, key), plan: byGroup(planned, key) })).filter((r) => r.habits !== 0 || r.plan !== 0),
    { label: "Payable", habits: habits.payable, plan: planned.payable, total: true },
    ...(habits.export_credit > 0 || planned.export_credit > 0 ? [{ label: "Export credit", habits: -habits.export_credit, plan: -planned.export_credit }] : []),
    { label: "You pay", habits: habits.net_cost, plan: planned.net_cost, total: true },
  ];
}

export interface LineRow {
  label: string;
  note?: string;
  amount: number;
  total?: boolean;
}

/** Every line of one bill, then payable, then the export credit kept apart from it. */
export function billLineRows(bill: Bill): LineRow[] {
  return [
    ...bill.lines.map((l) => ({ label: l.label, note: l.note || undefined, amount: l.amount })),
    { label: "Payable", amount: bill.payable, total: true },
    ...(bill.export_credit > 0 ? [{ label: "Credit for units exported", amount: -bill.export_credit }] : []),
  ];
}

export function monthlySaving(plan: PlanResponse): number {
  return plan.bills.habits.net_cost - plan.bills.plan.net_cost;
}

// --- peak hours ------------------------------------------------------------------------------------

/** A heavy appliance whose usual hours fall in the peak window. */
export interface PeakAppliance {
  name: string;
  kw: number;
  peakHours: number; // a day, on the days it runs
  extraRs: number; // a day: the peak premium (TOU) or the grid cost (slab homes with solar)
}

export interface PeakSummary {
  tou: boolean;
  window: [number, number];
  peakRate: number;
  otherRate: number;
  usualPeakUnits: number; // a day, from the grid, at the usual times
  planPeakUnits: number; // a day, from the grid, with the plan
  heavy: PeakAppliance[];
}

/** Appliances drawing this much or more are "heavy" for the peak-hours note. */
export const HEAVY_KW = 1;

/** Hours of a run (start hour, length) inside the window, counting a run that carries on past midnight. */
export function overlap(start: number, hours: number, [from, to]: [number, number]): number {
  const a = ((start % 24) + 24) % 24;
  const b = a + Math.min(hours, 24);
  const part = (x: number, y: number) => Math.max(0, Math.min(b, y) - Math.max(a, x));
  return part(from, to) + part(from + 24, to + 24);
}

/** What peak hours mean for this home on a typical day of the planned month. */
export function peakSummary(plan: PlanResponse, appliances: Appliance[], month: number): PeakSummary {
  const tou = plan.meta.billing_class === "tou";
  const h = plan.meta.slot_minutes / 60;
  const peakSlots = plan.slots.filter((s) => s.peak);
  const otherSlots = plan.slots.filter((s) => !s.peak);
  const peakRate = peakSlots.length ? Math.max(...peakSlots.map((s) => s.price)) : 0;
  const otherRate = otherSlots.length ? Math.min(...otherSlots.map((s) => s.price)) : peakRate;
  const window = plan.meta.peak_window;
  const summer = month >= 4 && month <= 10;
  const solar = plan.day.solar_kwh > 0;
  const heavy = appliances
    .filter((a) => (a.quantity * a.power_w) / 1000 >= HEAVY_KW)
    .map((a) => {
      const kw = (a.quantity * a.power_w) / 1000;
      const hours = summer ? a.hours_summer : a.hours_winter;
      const peakHours = hours > 0 && a.days_per_week > 0 ? overlap(a.usual_start, hours, window) : 0;
      const perUnit = tou ? peakRate - otherRate : solar ? peakRate : 0;
      return { name: a.name, kw, peakHours, extraRs: kw * peakHours * perUnit };
    })
    .filter((a) => a.peakHours > 0)
    .sort((x, y) => y.kw * y.peakHours - x.kw * x.peakHours);
  return {
    tou,
    window,
    peakRate,
    otherRate,
    usualPeakUnits: peakSlots.reduce((sum, s) => sum + s.usual_import_kw * h, 0),
    planPeakUnits: peakSlots.reduce((sum, s) => sum + s.import_kw * h, 0),
    heavy,
  };
}
