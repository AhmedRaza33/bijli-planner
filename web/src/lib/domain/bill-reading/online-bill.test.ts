import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyToHome, quickBillFrom } from "./apply";
import { findOnlineBill, readBarcodeLine, readOnlineBill, ZONE_KEYS, ZONES, zonesFromWords, type ZoneKey } from "./online-bill";
import { readBill, readBillText } from "./read";
import { CHECK_BELOW, missing, type Token } from "./types";
import { valuesFrom } from "./values";
import { newHousehold } from "@/lib/domain/household";
import { quickBillDefaults } from "@/lib/domain/requests";

const META = { cities: ["Lahore", "Karachi"], locations: [{ name: "Lahore", default_utility: "LESCO" }] } as never;

// What Tesseract returned for a made-up SPECIMEN of the GEPCO online bill (an image-only PDF, as
// "Print to PDF" makes): the whole page, then each box read on its own. Every value is invented.
const fixture = JSON.parse(readFileSync(new URL("./__fixtures__/ocr-online-specimen.json", import.meta.url), "utf8")) as { tokens: Token[]; zones: Record<ZoneKey, Token[]> };

describe("finding the online bill", () => {
  it("places the layout from the labels the page recognition found", () => {
    const p = findOnlineBill(fixture.tokens);
    expect(p).not.toBeNull();
    expect(p!.found).toEqual(["consumer", "meter", "charges", "history"]);
    // The page was recognised at 2400 px tall: 1.425 times the reference's 1684.
    expect(p!.scale).toBeCloseTo(2400 / 1684, 2);
  });

  it("doesn't take other bills for it", () => {
    for (const name of ["ocr-pitc-scan.json", "ocr-ke-photo.json"]) {
      const tokens = (JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8")) as { tokens: Token[] }).tokens;
      expect(findOnlineBill(tokens)).toBeNull();
    }
  });
});

describe("reading the online bill box by box", () => {
  const r = readBillText(fixture.tokens, fixture.zones);

  it("reads the connection", () => {
    expect(r.layout).toBe("online");
    expect(r.disco.value).toBe("GEPCO");
    expect(r.reference.value).toBe("09 11111 1111111");
    expect(r.consumerId.value).toBe("1199999999");
    expect(r.sanctionedLoad.value).toBe(4);
    expect(r.tariff.value).toBe("A-1A(01)");
    expect(r.tariffCategory.value).toBe("Domestic");
    // "Protected" is two letters from "Unprotected": it must not be read as it.
    expect(r.consumerClass.value).toBe("protected");
  });

  it("reads this month, with the readings confirming the units", () => {
    expect(r.billMonth.value).toEqual({ year: 2026, month: 10 });
    expect([r.readingDate.value, r.issueDate.value, r.dueDate.value]).toEqual(["2026-10-20", "2026-10-23", "2026-11-06"]);
    expect([r.previousReading.value, r.presentReading.value, r.multiplier.value, r.units.value]).toEqual([10000, 10187, 1, 187]);
    expect(r.units.confidence).toBeGreaterThanOrEqual(0.95);
    // Not the "Outstanding Units : 5" in the status box.
    expect(r.billStatus.value).toMatch(/Pro-Rata Consumption/);
    expect(r.units.note).toMatch(/pro-rata/);
  });

  it("reads every charge, and the totals agree", () => {
    const byKey = Object.fromEntries(r.charges.map((c) => [c.key, c.amount]));
    expect(byKey).toMatchObject({ electricity: 4812, subsidy: 612, net_electricity: 4200, taxes: 790, current_bill: 4990, arrears: 0, fpa: 420, late_surcharge_if_late: 216 });
    expect(r.charges.filter((c) => c.key !== "late_surcharge_if_late").every((c) => c.confidence >= 0.95)).toBe(true);
    expect(r.payable.value).toBe(5410);
    expect(r.payable.confidence).toBeGreaterThanOrEqual(0.95);
    expect(r.payableAfter.value).toBe(5843);
  });

  it("reads the twelve months of history, newest first", () => {
    expect(r.history).toHaveLength(12);
    expect(r.history[0]).toMatchObject({ year: 2026, month: 9, units: 172, amount: 5040 });
    expect(r.history[11]).toMatchObject({ year: 2025, month: 10, units: 96, amount: 2810 });
    expect(r.monthlyAverage.value).toBe(141);
  });

  it("leaves out what the online bill never prints", () => {
    expect([r.peakUnits, r.offpeakUnits, r.exportUnits, r.variableCharges, r.fixedCharges].every((f) => f.source === "missing")).toBe(true);
  });

  it("finds far more than reading the page without the layout does", () => {
    const plain = readBill(fixture.tokens);
    expect(plain.history.length).toBeLessThan(12);
    expect(r.consumerClass.value).not.toBeNull();
  });
});

describe("cross-checks", () => {
  const edit = (key: ZoneKey, from: string, to: string) => ({ ...fixture.zones, [key]: fixture.zones[key].map((t) => (t.text === from ? { ...t, text: to } : t)) });

  it("flags units the meter readings don't give", () => {
    const r = readOnlineBill(edit("units", "187", "181"), missing());
    expect(r.units.value).toBe(181);
    expect(r.units.confidence).toBeLessThan(CHECK_BELOW);
    expect(r.units.note).toMatch(/give 187 units/);
  });

  it("flags a total the charges don't add up to", () => {
    const r = readOnlineBill(edit("grandTotal", "5410", "5470"), missing());
    expect(r.charges.find((c) => c.key === "current_bill")!.confidence).toBeLessThan(CHECK_BELOW);
    expect(r.payable.value).toBe(5410);
    // The big figure and the bar-code line still agree on the amount payable.
    expect(r.payable.confidence).toBeGreaterThanOrEqual(0.95);
  });

  it("works out a missed multiplying factor from the readings", () => {
    const r = readOnlineBill({ ...fixture.zones, mf: [] }, missing());
    expect(r.multiplier).toMatchObject({ value: 1, source: "calculated" });
    expect(r.units.confidence).toBeGreaterThanOrEqual(0.95);
  });

  it("takes the reference two places agree on", () => {
    const r = readOnlineBill(edit("reference", "0911111111111", "0911111111117"), missing());
    expect(r.reference.value).toBe("09 11111 1111111");
  });

  it("reads the bar-code line", () => {
    const words = "NOV 26 - 13 12345 1234567 - 000006659 - 08 DEC 26 - 000006906 - 111226 - 6".split(" ").map((text, i) => ({ text, x: i * 10, y: 0, w: 8, h: 8, page: 1 }));
    expect(readBarcodeLine(words)).toEqual({ month: { year: 2026, month: 11 }, reference: "13 12345 1234567", payable: 6659, dueDate: "2026-12-08", payableAfter: 6906 });
  });
});

describe("an online bill saved with its text", () => {
  // A PDF saved from the browser keeps its text: words come with their places, in points.
  const at = (text: string, x: number, cy: number): Token => ({ text, x: 20 + x * 0.5, y: 30 + cy * 0.5 - 4, w: text.length * 4, h: 8, page: 1 });
  const inZone = (key: ZoneKey, text: string): Token[] => {
    const [x0, y0, x1, y1] = ZONES[key].rect;
    return text.split(" ").map((w, i, all) => at(w, (x0 + x1) / 2 - all.join(" ").length * 4 + i * 20, (y0 + y1) / 2));
  };
  const tokens = [
    ...["REFERENCE", "NO"].map((w, i) => at(w, 79.3 + i * 40, 224.3)),
    ...["CONSUMER", "ID"].map((w, i) => at(w, 79.3 + i * 40, 267.1)),
    ...["METER", "NO"].map((w, i) => at(w, 75.1 + i * 30, 444)),
    ...["Total", "Electricity", "Charges"].map((w, i) => at(w, 76.5 + i * 40, 545.4)),
    ...["Current", "Bill"].map((w, i) => at(w, 76.5 + i * 40, 639.6)),
    ...["MONTH", "STATUS", "UNITS"].map((w, i) => at(w, 76.5 + i * 60, 922)),
    ...inZone("load", "3"),
    ...inZone("units", "250"),
    ...inZone("previous", "1000"),
    ...inZone("present", "1250"),
    ...inZone("billMonth", "JUL 26"),
    ...inZone("category", "Unprotected"),
    at("GUJRANWALA", 400, 70),
    at("ELECTRIC", 480, 70),
    at("POWER", 540, 70),
  ];

  it("reads each box from the words in it", () => {
    const p = findOnlineBill(tokens);
    expect(p).not.toBeNull();
    expect(p!.scale).toBeCloseTo(0.5, 3);
    const r = readBillText(tokens, zonesFromWords(tokens, p!));
    expect([r.disco.value, r.sanctionedLoad.value, r.units.value, r.consumerClass.value]).toEqual(["GEPCO", 3, 250, "unprotected"]);
    expect(r.billMonth.value).toEqual({ year: 2026, month: 7 });
    expect(r.units.confidence).toBeGreaterThanOrEqual(0.95);
  });

  it("has a zone for every box it reads", () => {
    expect(ZONE_KEYS).toContain("historyLeft");
    expect(ZONE_KEYS).not.toContain("name");
  });
});

describe("using what the online bill says", () => {
  const v = valuesFrom(readBillText(fixture.tokens, fixture.zones));

  it("sets the class and twelve past months on a new home", () => {
    const { household, changes } = applyToHome("new-home", v, null, META);
    expect(household.consumer_class).toBe("protected");
    expect(household.sanctioned_load_kw).toBe(4);
    expect(household.bills).toHaveLength(12);
    expect(household.bills[0]).toMatchObject({ year: 2026, month: 10, units: 187, amount_rs: 5410 });
    expect(changes.some((c) => c.startsWith("Consumer class: protected"))).toBe(true);
  });

  it("fills the quick check, class included", () => {
    const { form, filled } = quickBillFrom(v, quickBillDefaults(null, new Date(2026, 10, 1)));
    expect(form).toMatchObject({ utility: "GEPCO", sanctioned_load_kw: 4, units: 187, year: 2026, month: 10, consumer_class: "protected" });
    expect(filled).toContain("consumer class");
  });

  it("warns about a connection that isn't a home", () => {
    const { notes } = applyToHome("update-home", { ...v, tariffCategory: "Commercial" }, newHousehold(), META);
    expect(notes.some((n) => n.includes("commercial connection"))).toBe(true);
  });
});
