import { describe, expect, it } from "vitest";
import type { PlanResponse } from "@/lib/api/types";
import plans from "./__fixtures__/plans.json";
import { num, rs } from "./format";
import { billLineRows, compareRows, defaultSettings, monthlySaving, objectiveParts, planYears, problemSize, todayEntries } from "./plan";

const TOU_JULY = (plans as unknown as Record<string, PlanResponse>)["TOU home with 5 kW of solar (Lahore)|2026-07"];
const UPS_JULY = (plans as unknown as Record<string, PlanResponse>)["UPS home with lead-acid batteries (Multan)|2026-07"];

// Expected strings below were read off the first website's Plan and Bill screens for the same home
// and month (TOU home with 5 kW of solar, July 2026), before it was replaced.

describe("plan screen matches the first website", () => {
  it("what to do, in time order", () => {
    const entries = todayEntries(TOU_JULY);
    const shown = entries.map((e) => (e.kind === "item" ? `${e.item.planned_text} ${e.item.name}` : `${e.action.when} ${e.action.title}`));
    expect(shown).toEqual([
      "12:00-12:50 Water motor, 1 HP",
      "12:00-12:30 Iron",
      "12:00-16:00 and 18:00-19:00 Pre-cool with the AC in lounge",
      "13:00-14:00 Washing machine (semi-automatic)",
    ]);
    // Done ticks are stored under these ids, so they must not change.
    expect(entries.map((e) => e.id)).toEqual(["item:water_motor", "item:iron", "action:precool:12:00-16:00 and 18:00-19:00", "item:washing_machine"]);
  });

  it("battery actions sort in with moved appliances", () => {
    const slots = todayEntries(UPS_JULY).map((e) => e.slot);
    expect(slots).toEqual([...slots].sort((a, b) => a - b));
    expect(todayEntries(UPS_JULY).length).toBe(UPS_JULY.items.filter((i) => i.moved).length + UPS_JULY.actions.length);
  });

  it("headline figures", () => {
    expect(rs(TOU_JULY.monthly_saving_rs)).toBe("Rs 3,198");
    expect(rs(TOU_JULY.day.saving_rs)).toBe("Rs 80");
    expect(rs(TOU_JULY.bills.plan.net_cost)).toBe("Rs 33,566");
    expect(rs(TOU_JULY.bills.habits.net_cost)).toBe("Rs 36,764");
    expect(`${num(TOU_JULY.day.self_use_kwh, 1)} of ${num(TOU_JULY.day.solar_kwh, 1)} kWh`).toBe("9.8 of 18.3 kWh");
    expect(num(TOU_JULY.day.export_kwh, 1)).toBe("8.4");
    expect(`${num(TOU_JULY.day.import_kwh, 1)} / ${num(TOU_JULY.day.usual_import_kwh, 1)}`).toBe("23 / 26");
  });

  it("what the planner weighs", () => {
    expect(objectiveParts(TOU_JULY).map((p) => `${p.label} ${rs(p.plan)} ${rs(p.habits)}`)).toEqual([
      "Electricity cost Rs 831 Rs 912",
      "Moving appliances from their usual time Rs 3 Rs 0",
    ]);
    expect(problemSize(TOU_JULY)).toBe("177 variables, 115 rows, 42 integers, 1 nodes");
  });
});

describe("bill screen matches the first website", () => {
  it("side by side", () => {
    const rows = compareRows(TOU_JULY.bills.habits, TOU_JULY.bills.plan).map((r) => `${r.label} ${rs(r.habits)} ${rs(r.plan)}`);
    expect(rows).toEqual([
      "Energy charges Rs 31,761 Rs 27,882",
      "Fixed charges Rs 2,363 Rs 2,363",
      "Taxes and duties Rs 6,142 Rs 5,444",
      "Payable Rs 40,266 Rs 35,689",
      "Export credit −Rs 3,502 −Rs 2,122",
      "You pay Rs 36,764 Rs 33,566",
    ]);
    expect(rs(monthlySaving(TOU_JULY))).toBe("Rs 3,198");
    expect(`${num(TOU_JULY.bills.habits.billed_units, 0)} / ${num(TOU_JULY.bills.plan.billed_units, 0)}`).toBe("806 / 714");
    expect(`${num(TOU_JULY.bills.habits.peak_units, 0)} / ${num(TOU_JULY.bills.plan.peak_units, 0)}`).toBe("319 / 262");
    const range = TOU_JULY.bills.plan_range!;
    expect(`${rs(Math.min(...range))} to ${rs(Math.max(...range))}`).toBe("Rs 32,105 to Rs 36,415");
  });

  it("every line, then payable, then the export credit", () => {
    const rows = billLineRows(TOU_JULY.bills.plan);
    expect(rows.at(-2)).toEqual({ label: "Payable", amount: TOU_JULY.bills.plan.payable, total: true });
    expect(rows.at(-1)).toEqual({ label: "Credit for units exported", amount: -TOU_JULY.bills.plan.export_credit });
    expect(rows.length).toBe(TOU_JULY.bills.plan.lines.length + 2);
  });
});

describe("settings", () => {
  it("default plan settings are this month, typical weather, exact method, one-hour slots", () => {
    expect(defaultSettings(new Date(2026, 11, 16))).toEqual({ year: 2026, month: 12, scenario: "typical", method: "milp", slotMinutes: 60, outageDay: true });
  });

  it("years offered start at 2026", () => {
    expect(planYears(new Date(2026, 5, 1))).toEqual([2026, 2027]);
    expect(planYears(new Date(2028, 5, 1))).toEqual([2027, 2028, 2029]);
  });
});
