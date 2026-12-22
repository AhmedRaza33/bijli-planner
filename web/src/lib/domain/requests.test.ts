import { describe, expect, it } from "vitest";
import { newHousehold } from "./household";
import { quickBillBody, quickBillDefaults, quickBillReady, rupeeAxis, whatIfChange, whatIfDefaults, whatIfRows } from "./requests";

describe("quick bill (from the first website's QuickBill.tsx)", () => {
  const now = new Date(2026, 11, 16);

  it("starts from the saved home's connection", () => {
    expect(quickBillDefaults(null, now)).toEqual({
      utility: "LESCO", sanctioned_load_kw: 3, phase: 1, consumer_class: "auto", units: 250, peak_units: null,
      export_units: 0, export_mode: "none", year: 2026, month: 12, filer: true,
    });
    const home = { ...newHousehold(), utility: "IESCO", sanctioned_load_kw: 7, phase: 3 };
    expect(quickBillDefaults(home, now)).toMatchObject({ utility: "IESCO", sanctioned_load_kw: 7, phase: 3 });
  });

  it("sends peak units only for time-of-use meters, and needs them there", () => {
    const form = { ...quickBillDefaults(null, now), peak_units: 40 };
    expect(quickBillBody(form).peak_units).toBeNull();
    expect(quickBillBody({ ...form, sanctioned_load_kw: 5 }).peak_units).toBe(40);
    expect(quickBillReady({ ...form, sanctioned_load_kw: 5, peak_units: null })).toBe(false);
    expect(quickBillReady({ ...form, sanctioned_load_kw: 4, peak_units: null })).toBe(true);
  });
});

describe("what-if (from the first website's WhatIf.tsx)", () => {
  it("changes sent for each kind", () => {
    const forms = whatIfDefaults();
    expect(whatIfChange("panels", forms, "T1")).toEqual({ kind: "panels", add_kwp: 3, export_mode: "net_billing", cost_rs: 330000 });
    expect(whatIfChange("battery", forms, "T1")).toEqual({ kind: "battery", setup: "hybrid", chemistry: "lithium", capacity_kwh: 5, cost_rs: 350000 });
    expect(whatIfChange("inverter_ac", forms, "T1")).toEqual({ kind: "inverter_ac", cost_rs: 180000 });
    expect(whatIfChange("tariff", forms, "T1")).toEqual({ kind: "tariff", tariff_id: "T1" });
    expect(whatIfChange("tariff", { ...forms, tariffId: "T2" }, "T1")).toEqual({ kind: "tariff", tariff_id: "T2" });
  });

  it("month labels and the rupee axis", () => {
    expect(whatIfRows([{ year: 2027, month: 1, before_rs: 5000, after_rs: 4200, saving_rs: 800 }])).toEqual([{ month: "Jan 27", before: 5000, after: 4200, saving: 800 }]);
    expect(rupeeAxis(12500)).toBe("13k");
    expect(rupeeAxis(950)).toBe("950");
    expect(rupeeAxis(-2000)).toBe("-2k");
  });
});
