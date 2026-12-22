import { describe, expect, it } from "vitest";
import { billedForUnits, matchingAdjustment } from "./match";
import { emptyValues } from "./values";

describe("matching the planner's bill to a real one", () => {
  it("finds the per-unit adjustment that closes the gap", () => {
    // 133 units: Rs 5,327 at no adjustment, each Rs 1 a unit adds 133 units plus 18% GST.
    const atZero = 5327;
    const atOne = atZero + 133 * 1.18;
    const x = matchingAdjustment(atZero, atOne, 6659)!;
    expect(x).toBeCloseTo(1332 / (133 * 1.18), 2);
    expect(atZero + x * (atOne - atZero)).toBeCloseTo(6659, 0);
  });

  it("can be negative, and gives up when the gap is out of range", () => {
    expect(matchingAdjustment(5000, 5157, 4900)).toBeLessThan(0);
    expect(matchingAdjustment(5000, 5157, 50000)).toBeNull();
    expect(matchingAdjustment(5000, 5000, 6000)).toBeNull();
    expect(matchingAdjustment(5000, 5157, 5000)).toBeNull();
  });

  it("leaves arrears and instalments out of what the bill charged", () => {
    const v = {
      ...emptyValues(),
      payable: 9000,
      charges: [
        { key: "arrears", label: "Arrears", amount: 2000 },
        { key: "installment", label: "Instalment", amount: 341 },
        { key: "fpa", label: "FFCA", amount: 757 },
      ],
    };
    expect(billedForUnits(v)).toEqual({ billed: 6659, leftOut: true });
  });
});
