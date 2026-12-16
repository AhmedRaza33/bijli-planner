import { describe, expect, it } from "vitest";
import legacy, { decode } from "./__fixtures__/legacy";
import { compact, niceScale, niceStep, powers, runs, tickInterval } from "./scales";

describe("chart scales match the first website", () => {
  it("nice scales", () => {
    for (const c of legacy.niceScale) {
      const lo = decode(c.lo) as number;
      const hi = decode(c.hi) as number;
      const out = c.count === "default" ? niceScale(lo, hi) : niceScale(lo, hi, c.count as number);
      expect(out).toEqual(c.out);
    }
  });

  it("nice steps", () => {
    for (const c of legacy.niceStep) expect(niceStep(c.range, c.count)).toBe(c.out);
  });

  it("compact labels", () => {
    for (const c of legacy.compact) expect(compact(c.v)).toBe(c.out);
  });

  it("runs of flags", () => {
    for (const c of legacy.runs) expect(runs(c.flags)).toEqual(c.out);
  });

  it("tick interval and powers of ten", () => {
    for (const c of legacy.tickInterval) expect(tickInterval(c.slotMinutes)).toBe(c.out);
    for (const c of legacy.powers) expect(powers(c.min, c.max)).toEqual(c.out);
  });
});
