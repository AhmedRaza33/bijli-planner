import { describe, expect, it } from "vitest";
import legacy, { decode } from "./__fixtures__/legacy";
import { CLASS_LABEL, MONTHS, MONTHS_SHORT, SUMMER_MONTHS, cap, fixed, hourLabel, monthYear, num, rs, todayKey } from "./format";
import { DAYS_PER_MONTH } from "./household";

describe("formatting matches the first website", () => {
  it.each(legacy.formatting.map((c) => [String(c.value), String(c.digits), c] as const))("value %s, digits %s", (_v, _d, c) => {
    const value = decode(c.value);
    if (c.digits === "default") {
      expect(rs(value)).toBe(c.rs);
      expect(num(value)).toBe(c.num);
      expect(fixed(value)).toBe(c.fixed);
    } else {
      expect(rs(value, c.digits as number)).toBe(c.rs);
      expect(num(value, c.digits as number)).toBe(c.num);
      expect(fixed(value, c.digits as number)).toBe(c.fixed);
    }
  });

  it("hour labels", () => {
    for (const c of legacy.hourLabel) expect(hourLabel(c.h)).toBe(c.label);
  });

  it("month and year", () => {
    for (const c of legacy.monthYear) expect(monthYear(c.year, c.month)).toBe(c.text);
  });

  it("capitalising", () => {
    for (const c of legacy.cap) expect(cap(c.text)).toBe(c.out);
  });

  it("constants", () => {
    expect(MONTHS).toEqual(legacy.constants.MONTHS);
    expect(MONTHS_SHORT).toEqual(legacy.constants.MONTHS_SHORT);
    expect([...SUMMER_MONTHS]).toEqual(legacy.constants.SUMMER_MONTHS);
    expect(CLASS_LABEL).toEqual(legacy.constants.CLASS_LABEL);
    expect(DAYS_PER_MONTH).toBe(legacy.constants.DAYS_PER_MONTH);
  });

  it("today's key uses the local date", () => {
    expect(todayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(todayKey(new Date(2026, 11, 31))).toBe("2026-12-31");
  });
});
