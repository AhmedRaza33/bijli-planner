// What the Plan and Bill screens derive from the planner's answer. The rules are the first website's
// (pages/Plan.tsx and pages/Bill.tsx), moved out of the components so they can be tested.

import type { ActionItem, Bill, PlanResponse, PlanSettings, ScheduleItem } from "@/lib/api/types";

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
