import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyToHome, billRows, cityFor, quickBillFrom } from "./apply";
import { billChecks, missingForMode, type BillValues } from "./checks";
import { checkBillFile, claimedKind, sniffKind } from "./file";
import { findLabel, toLines } from "./layout";
import { readBill, textAmount } from "./read";
import { fixDigits, levenshtein, parseDate, parseMoney, parseMonthYear, parseReference, parseTariff } from "./text";
import { CHECK_BELOW, type Token } from "./types";
import { emptyValues, valuesFrom } from "./values";
import { newHousehold } from "@/lib/domain/household";
import { quickBillDefaults } from "@/lib/domain/requests";

// Bills are drawn as fixed-width text: every character is 6 units wide and every line 14 tall, so a
// word's place on the line is its place on the page. Two or more spaces start a new column.
const CHAR = 6;
const LINE = 14;

function page(text: string, opts: { conf?: (word: string) => number; page?: number } = {}): Token[] {
  const tokens: Token[] = [];
  text.split("\n").forEach((line, row) => {
    for (const m of line.matchAll(/\S+/g)) {
      tokens.push({ text: m[0], x: (m.index ?? 0) * CHAR, y: row * LINE, w: m[0].length * CHAR, h: 10, page: opts.page ?? 1, conf: opts.conf?.(m[0]) });
    }
  });
  return tokens;
}

const NOW = new Date(2026, 7, 15); // 15 August 2026

// Laid out like the bills of the companies billed by PITC: labels on top, values under them.
const PITC = `
LAHORE ELECTRIC SUPPLY COMPANY                                    LESCO
ELECTRICITY CONSUMER BILL
CONSUMER ID     TARIFF        LOAD     OLD A/C NO
4412345         A-1(01)       3        11223344
REFERENCE NO            BILL MONTH     READING DATE     ISSUE DATE     DUE DATE
12 11111 1111111 U      JUL 26         24-JUL-26        26-JUL-26      07-AUG-26
METER NO     PREVIOUS     PRESENT     MF     UNITS     STATUS
A1234567     10000        10301       1      301       OK
MONTH     UNITS     BILL      PAYMENT
JUN26     280       12000     12000
MAY26     250       10150     10150
APR26     150       5000      5000
MAR26     120       4100      4100
FEB26     110       3900      3900
JAN26     130       4300      4300
COST OF ELECTRICITY             10974
FIXED CHARGES                   1200
FUEL PRICE ADJUSTMENT           0
QTR TARIFF ADJ                  360
ELECTRICITY DUTY                165
TV FEE                          35
GST                             2256
PAYABLE WITHIN DUE DATE         14990
PAYABLE AFTER DUE DATE          16500
`;

// Laid out with each label and its value on one line, as on K-Electric's bills.
const KE = `
K-ELECTRIC
Account No: 0400012345678          Consumer No: 7788990
Tariff: A1-R                       Sanctioned Load: 5.000 KW
Billing Month: July 2026           Due Date: 07 Aug 2026
Peak Units: 262                    Off Peak Units: 452
Units Consumed: 714
MDI: 4.20 kW
Energy Charges: Rs. 27,882         Fixed Charges: 2,363
FCA: -1,200                        Electricity Duty: 1,045
Sales Tax: 5,444                   Income Tax: 0
Amount Payable: Rs. 35,689
`;

describe("text", () => {
  it("measures edit distance and gives up past the limit", () => {
    expect(levenshtein("REFERENCE", "REFERENCE")).toBe(0);
    expect(levenshtein("REFERENCE", "REFERENSE")).toBe(1);
    expect(levenshtein("KITTEN", "SITTING")).toBe(3);
    expect(levenshtein("ABCDEFGH", "ZZZZZZZZ", 2)).toBe(3);
  });

  it("reads misread digits only in tokens that are mostly digits", () => {
    expect(fixDigits("3O1")).toEqual({ text: "301", fixed: true });
    expect(fixDigits("1,2l4")).toEqual({ text: "1,214", fixed: true });
    expect(fixDigits("SOLAR").fixed).toBe(false);
    expect(fixDigits("301").fixed).toBe(false);
  });

  it("parses money, credits and rupee signs", () => {
    const t = (s: string) => page(s);
    expect(parseMoney(t("Rs. 9,089.66"))?.value).toBe(9089.66);
    expect(parseMoney(t("PKR 120"))?.value).toBe(120);
    expect(parseMoney(t("1,050-"))?.value).toBe(-1050);
    expect(parseMoney(t("(120)"))?.value).toBe(-120);
    expect(parseMoney(t("Rs"))).toBeNull();
  });

  it("parses months and dates in the ways bills print them", () => {
    const t = (s: string) => page(s);
    expect(parseMonthYear(t("JUL 26"))?.value).toEqual({ year: 2026, month: 7 });
    expect(parseMonthYear(t("JUL-26"))?.value).toEqual({ year: 2026, month: 7 });
    expect(parseMonthYear(t("July 2026"))?.value).toEqual({ year: 2026, month: 7 });
    expect(parseMonthYear(t("0CT25"))?.value).toEqual({ year: 2025, month: 10 });
    expect(parseMonthYear(t("07/2026"))?.value).toEqual({ year: 2026, month: 7 });
    expect(parseMonthYear(t("13/2026"))).toBeNull();
    expect(parseDate(t("07-AUG-26"))?.value).toBe("2026-08-07");
    expect(parseDate(t("07 Aug 2026"))?.value).toBe("2026-08-07");
    expect(parseDate(t("07/08/2026"))?.value).toBe("2026-08-07");
    expect(parseDate(t("31-FEB-26"))).toBeNull();
  });

  it("parses reference numbers and tariff codes", () => {
    expect(parseReference(page("12 11111 1111111 U"))?.value).toBe("12 11111 1111111 U");
    expect(parseReference(page("0400012345678"))?.value).toBe("0400012345678");
    expect(parseReference(page("12345"))).toBeNull();
    expect(parseTariff(page("A-1(01)"))?.value).toBe("A-1(01)");
    expect(parseTariff(page("A-1a(01)T"))?.value).toBe("A-1a(01)T");
    expect(parseTariff(page("A1-R"))?.value).toBe("A1-R");
    expect(parseTariff(page("LOAD"))).toBeNull();
  });
});

describe("layout", () => {
  it("groups words into lines and finds labels with a misread letter", () => {
    const lines = toLines(page("REFERENCE N0   BILL MONTH\n12 345"));
    expect(lines).toHaveLength(2);
    expect(findLabel(lines, "REFERENCE NO")).toHaveLength(1);
    expect(findLabel(lines, "GST")).toHaveLength(0);
  });

  it("doesn't let short labels match by accident", () => {
    const lines = toLines(page("GTS 100"));
    expect(findLabel(lines, "GST")).toHaveLength(0);
  });
});

describe("reading a PITC-style bill", () => {
  const r = readBill(page(PITC), NOW);

  it("reads the fields under their labels", () => {
    expect(r.disco.value).toBe("LESCO");
    expect(r.consumerId.value).toBe("4412345");
    expect(r.tariff.value).toBe("A-1(01)");
    expect(r.sanctionedLoad.value).toBe(3);
    expect(r.reference.value).toBe("12 11111 1111111 U");
    expect(r.billMonth.value).toEqual({ year: 2026, month: 7 });
    expect(r.dueDate.value).toBe("2026-08-07");
    expect(r.previousReading.value).toBe(10000);
    expect(r.presentReading.value).toBe(10301);
    expect(r.multiplier.value).toBe(1);
    expect(r.units.value).toBe(301);
    expect(r.units.source).toBe("extracted");
  });

  it("is sure of every field on a clean bill", () => {
    const unsure = Object.entries(r).filter(([, f]) => f && typeof f === "object" && "source" in f && f.source === "extracted" && f.confidence < CHECK_BELOW);
    expect(unsure.map(([k]) => k)).toEqual([]);
    expect(r.disco.note).toBeNull();
  });

  it("takes the amount payable within the due date, not after it", () => {
    expect(r.payable.value).toBe(14990);
    expect(r.payable.note).toBeNull();
  });

  it("reads the charges and leaves out the zero ones", () => {
    expect(r.variableCharges.value).toBe(10974);
    expect(r.fixedCharges.value).toBe(1200);
    const byKey = Object.fromEntries(r.charges.map((c) => [c.key, c.amount]));
    expect(byKey).toEqual({ qta: 360, ed: 165, tv: 35, gst: 2256 });
  });

  it("reads the history table, not the units under its heading", () => {
    expect(r.history.map((h) => [h.year, h.month, h.units, h.amount])).toEqual([
      [2026, 6, 280, 12000],
      [2026, 5, 250, 10150],
      [2026, 4, 150, 5000],
      [2026, 3, 120, 4100],
      [2026, 2, 110, 3900],
      [2026, 1, 130, 4300],
    ]);
  });

  it("works out what isn't printed, and says so", () => {
    expect(r.monthlyAverage.source).toBe("calculated");
    expect(r.monthlyAverage.value).toBe(Math.round((280 + 250 + 150 + 120 + 110 + 130) / 6));
    expect(r.unitRate.source).toBe("calculated");
    expect(r.unitRate.value).toBeCloseTo(10974 / 301, 2);
  });

  it("leaves out what isn't there", () => {
    expect(r.peakUnits.source).toBe("missing");
    expect(r.peakUnits.value).toBeNull();
    expect(r.exportUnits.value).toBeNull();
    expect(r.mdi.value).toBeNull();
  });
});

describe("reading a K-Electric-style bill", () => {
  const r = readBill(page(KE), NOW);

  it("reads labels with the value beside them", () => {
    expect(r.disco.value).toBe("K-Electric");
    expect(r.reference.value).toBe("0400012345678");
    expect(r.consumerId.value).toBe("7788990");
    expect(r.tariff.value).toBe("A1-R");
    expect(r.sanctionedLoad.value).toBe(5);
    expect(r.billMonth.value).toEqual({ year: 2026, month: 7 });
    expect(r.dueDate.value).toBe("2026-08-07");
    expect(r.units.value).toBe(714);
    expect(r.peakUnits.value).toBe(262);
    expect(r.offpeakUnits.value).toBe(452);
    expect(r.mdi.value).toBe(4.2);
    expect(r.payable.value).toBe(35689);
    expect(r.variableCharges.value).toBe(27882);
    expect(r.fixedCharges.value).toBe(2363);
  });

  it("is sure of every field on a clean bill", () => {
    const unsure = Object.entries(r).filter(([, f]) => f && typeof f === "object" && "source" in f && f.source === "extracted" && f.confidence < CHECK_BELOW);
    expect(unsure.map(([k]) => k)).toEqual([]);
  });

  it("keeps credits negative and doesn't call an FCA anything else", () => {
    const byKey = Object.fromEntries(r.charges.map((c) => [c.key, c.amount]));
    expect(byKey.fpa).toBe(-1200);
    expect(byKey.ed).toBe(1045);
    expect(byKey.gst).toBe(5444);
    expect(byKey.income_tax).toBeUndefined();
  });

  it("has no history table, so no average", () => {
    expect(r.history).toEqual([]);
    expect(r.monthlyAverage.source).toBe("missing");
  });
});

describe("time-of-use meter rows", () => {
  const TOU = `
MEPCO   MULTAN ELECTRIC POWER COMPANY
SANCTIONED LOAD   7 KW
BILL MONTH   JUL-26
METER NO     PREVIOUS     PRESENT     MF     UNITS
PEAK         1000         1262        1      262
OFF PEAK     5000         5452        1      452
`;
  const r = readBill(page(TOU), NOW);

  it("reads peak and off-peak rows and adds them up", () => {
    expect(r.peakUnits.value).toBe(262);
    expect(r.offpeakUnits.value).toBe(452);
    expect(r.units.value).toBe(714);
    expect(r.units.source).toBe("calculated");
  });

  it("doesn't take the units column heading for the total", () => {
    expect(r.units.note).toBe("Peak plus off-peak units.");
  });

  it("leaves the single-rate readings empty", () => {
    expect(r.previousReading.value).toBeNull();
    expect(r.presentReading.value).toBeNull();
  });

  it("flags a row whose readings don't give its units", () => {
    const bad = readBill(page(TOU.replace("1262        1      262", "1262        1      292")), NOW);
    expect(bad.peakUnits.value).toBe(292);
    expect(bad.peakUnits.confidence).toBeLessThan(CHECK_BELOW);
    expect(bad.peakUnits.note).toMatch(/readings/);
  });
});

describe("reading noisy or partial text", () => {
  it("reads through misread letters, but marks the value to be checked", () => {
    const noisy = PITC.replace("REFERENCE NO", "REFERENSE N0").replace("PAYABLE WITHIN DUE DATE         14990", "PAYABLE WITHIN DUE DATE         14,99O");
    const r = readBill(page(noisy), NOW);
    expect(r.reference.value).toBe("12 11111 1111111 U");
    expect(r.payable.value).toBe(14990);
    expect(r.payable.confidence).toBeLessThan(CHECK_BELOW);
  });

  it("trusts a misread number that the meter readings confirm", () => {
    const r = readBill(page(PITC.replace("10301       1      301", "10301       1      3O1")), NOW);
    expect(r.units.value).toBe(301);
    expect(r.units.confidence).toBeGreaterThanOrEqual(CHECK_BELOW);
  });

  it("carries the recogniser's doubt into the field", () => {
    const r = readBill(page(PITC, { conf: (w) => (w === "14990" ? 0.4 : 0.95) }), NOW);
    expect(r.payable.value).toBe(14990);
    expect(r.payable.confidence).toBeLessThan(CHECK_BELOW);
  });

  it("works the units out from the readings when they aren't printed", () => {
    const partial = `
LESCO
PREVIOUS READING   10000
PRESENT READING    10301
`;
    const r = readBill(page(partial), NOW);
    expect(r.units.value).toBe(301);
    expect(r.units.source).toBe("calculated");
    expect(r.units.note).toMatch(/multiplying factor taken as 1/);
  });

  it("finds nothing in a page with no bill on it, rather than guessing", () => {
    const r = readBill(page("Thank you for paying on time.\nKeep this slip."), NOW);
    expect(r.disco.value).toBeNull();
    expect(r.units.value).toBeNull();
    expect(r.payable.value).toBeNull();
    expect(r.billMonth.value).toBeNull();
    expect(r.history).toEqual([]);
  });

  it("flags two different amounts payable instead of picking one quietly", () => {
    const r = readBill(page("LESCO\nPAYABLE WITHIN DUE DATE   14990\nTOTAL PAYABLE   14800"), NOW);
    expect(r.payable.value).toBe(14990);
    expect(r.payable.confidence).toBeLessThanOrEqual(0.5);
    expect(r.payable.note).toMatch(/Also found 14800/);
  });

  it("prefers the units the meter readings give over a stray number", () => {
    const stray = PITC.replace("GST                             2256", "GST                             2256\nPROTECTED UPTO 200 UNITS          6");
    const r = readBill(page(stray), NOW);
    expect(r.units.value).toBe(301);
    expect(r.units.confidence).toBeGreaterThanOrEqual(CHECK_BELOW);
  });

  it("doesn't mistake a shared word for a company's name", () => {
    const r = readBill(page("LAHORE ELECTRIC SUPPLY COMPANY\nELECTRIC BILL"), NOW);
    expect(r.disco.value).toBe("LESCO");
    expect(r.disco.note).toBeNull();
  });

  it("flags a bill that names two companies", () => {
    const r = readBill(page("LESCO\nPayments also accepted for IESCO customers"), NOW);
    expect(r.disco.confidence).toBeLessThan(CHECK_BELOW);
    expect(r.disco.note).toMatch(/LESCO and IESCO|IESCO and LESCO/);
  });

  it("measures how much text a page has", () => {
    expect(textAmount(page("ab 12"))).toBe(4);
    expect(textAmount([])).toBe(0);
  });
});

describe("history laid out across the page", () => {
  const ACROSS = `
FESCO
MONTH    FEB-26   MAR-26   APR-26   MAY-26   JUN-26
UNITS    110      120      150      250      280
BILL     3900     4100     5000     10150    12000
`;
  it("reads a column a month", () => {
    const r = readBill(page(ACROSS), NOW);
    expect(r.history.map((h) => [h.month, h.units, h.amount])).toEqual([
      [6, 280, 12000],
      [5, 250, 10150],
      [4, 150, 5000],
      [3, 120, 4100],
      [2, 110, 3900],
    ]);
  });
});

describe("checks", () => {
  const base: BillValues = { ...valuesFrom(readBill(page(PITC), NOW)) };

  it("confirms readings that give the units", () => {
    const c = billChecks(base, NOW);
    expect(c.find((x) => x.key === "readings")?.status).toBe("ok");
    expect(c.find((x) => x.key === "history")?.status).toBe("ok");
  });

  it("warns when readings and units disagree", () => {
    const c = billChecks({ ...base, units: 350 }, NOW);
    expect(c.find((x) => x.key === "readings")?.status).toBe("warn");
  });

  it("warns about a month that hasn't come yet", () => {
    const c = billChecks({ ...base, billMonth: { year: 2027, month: 3 } }, NOW);
    expect(c.find((x) => x.key === "month")?.status).toBe("warn");
  });

  it("warns when peak and off-peak don't add up", () => {
    const c = billChecks({ ...base, peakUnits: 100, offpeakUnits: 150, units: 301 }, NOW);
    expect(c.find((x) => x.key === "tou")?.status).toBe("warn");
  });

  it("counts gaps in the history", () => {
    const history = base.history.filter((h) => h.month !== 4);
    const c = billChecks({ ...base, history }, NOW);
    expect(c.find((x) => x.key === "history")?.text).toMatch(/1 gap/);
  });

  it("says what's still needed for each use", () => {
    expect(missingForMode(base, "new-home")).toEqual([]);
    expect(missingForMode({ ...base, disco: null }, "update-home")).toContain("the electricity company");
    expect(missingForMode({ ...emptyValues() }, "add-bills")).toHaveLength(1);
    expect(missingForMode({ ...base, billMonth: null }, "quick-bill")).toContain("the bill month");
  });
});

describe("applying a confirmed bill", () => {
  const meta = {
    cities: ["Lahore", "Karachi", "Islamabad", "Peshawar", "Multan", "Quetta"],
    locations: [
      { name: "Lahore", default_utility: "LESCO" },
      { name: "Karachi", default_utility: "K-Electric" },
      { name: "Islamabad", default_utility: "IESCO" },
      { name: "Peshawar", default_utility: "PESCO" },
      { name: "Multan", default_utility: "MEPCO" },
      { name: "Quetta", default_utility: "QESCO" },
    ],
  };
  const v = valuesFrom(readBill(page(PITC), NOW));

  it("picks the company's city, or the nearest one the planner has", () => {
    expect(cityFor("K-Electric", meta)).toEqual({ city: "Karachi", exact: true });
    expect(cityFor("HESCO", meta)).toEqual({ city: "Karachi", exact: false });
    expect(cityFor("NOPE", meta)).toBeNull();
  });

  it("makes past-bill rows, newest first, with the bill's own month on top", () => {
    const rows = billRows(v, false);
    expect(rows[0]).toEqual({ year: 2026, month: 7, units: 301, peak_units: null, export_units: 0, mdi_kw: null, amount_rs: 14990 });
    expect(rows).toHaveLength(7);
    expect(rows[6]).toMatchObject({ year: 2026, month: 1, units: 130, amount_rs: 4300 });
  });

  it("keeps peak units only on time-of-use rows, and never above the units", () => {
    expect(billRows({ ...v, peakUnits: 90 }, true)[0].peak_units).toBe(90);
    expect(billRows({ ...v, peakUnits: 90 }, false)[0].peak_units).toBeNull();
    expect(billRows({ ...v, peakUnits: 900 }, true)[0].peak_units).toBeNull();
  });

  it("drops history months after the bill month", () => {
    const rows = billRows({ ...v, history: [...v.history, { year: 2026, month: 9, units: 999, amount: null, raw: "" }] }, false);
    expect(rows.some((r) => r.units === 999)).toBe(false);
  });

  it("starts a new home from the bill and says every change", () => {
    const out = applyToHome("new-home", v, null, meta);
    expect(out.household.utility).toBe("LESCO");
    expect(out.household.city).toBe("Lahore");
    expect(out.household.sanctioned_load_kw).toBe(3);
    expect(out.household.ptv_fee_rs).toBe(35);
    expect(out.household.bills).toHaveLength(7);
    expect(out.household.appliances).toEqual([]);
    expect(out.changes.join("\n")).toMatch(/Electricity company: LESCO[\s\S]*Sanctioned load: 3 kW[\s\S]*City: Lahore[\s\S]*TV fee: Rs 35[\s\S]*Past bills: 7 months \(Jan 2026 to Jul 2026\)/);
  });

  it("updates a home without touching its city, appliances or other bills", () => {
    const home = { ...newHousehold(), city: "Multan", utility: "MEPCO", appliances: [], bills: [{ year: 2025, month: 12, units: 90, peak_units: null, export_units: 0, mdi_kw: null, amount_rs: null }] };
    const out = applyToHome("update-home", v, home, meta);
    expect(out.household.city).toBe("Multan");
    expect(out.notes.join(" ")).toMatch(/LESCO homes are closest to Lahore[^.]*set to Multan/);
    expect(out.household.utility).toBe("LESCO");
    expect(out.household.bills.map((b) => `${b.year}-${b.month}`)).toEqual(["2026-7", "2026-6", "2026-5", "2026-4", "2026-3", "2026-2", "2026-1", "2025-12"]);
  });

  it("adds bills only, when that's all that was asked", () => {
    const home = { ...newHousehold(), utility: "MEPCO", sanctioned_load_kw: 7 };
    const out = applyToHome("add-bills", v, home, meta);
    expect(out.household.utility).toBe("MEPCO");
    expect(out.household.sanctioned_load_kw).toBe(7);
    expect(out.changes).toHaveLength(1);
    expect(out.notes.join(" ")).toMatch(/Peak units/);
  });

  it("fills the quick bill check with what was read, and only that", () => {
    const form = quickBillDefaults(null, NOW);
    const { form: next, filled } = quickBillFrom({ ...emptyValues(), disco: "IESCO", units: 410 }, form);
    expect(next.utility).toBe("IESCO");
    expect(next.units).toBe(410);
    expect(next.sanctioned_load_kw).toBe(form.sanctioned_load_kw);
    expect(next.month).toBe(form.month);
    expect(filled).toEqual(["company", "units"]);
  });
});

describe("files", () => {
  const PDF = new TextEncoder().encode("%PDF-1.7\n");
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);

  it("knows a file by its bytes", () => {
    expect(sniffKind(PDF)).toBe("pdf");
    expect(sniffKind(PNG)).toBe("png");
    expect(sniffKind(JPG)).toBe("jpeg");
    expect(sniffKind(new TextEncoder().encode("hello"))).toBeNull();
    expect(claimedKind("bill.JPEG", "")).toBe("jpeg");
    expect(claimedKind("bill", "application/pdf")).toBe("pdf");
  });

  it("accepts bills and refuses the rest with a reason", () => {
    expect(checkBillFile({ name: "bill.pdf", type: "application/pdf", size: 1000 }, PDF)).toEqual({ ok: true, kind: "pdf" });
    expect(checkBillFile({ name: "photo.jpg", type: "image/jpeg", size: 1000 }, PNG)).toEqual({ ok: true, kind: "png" });
    const refuse = (f: { name: string; type: string; size: number }, head = PDF) => {
      const c = checkBillFile(f, head);
      return c.ok ? "" : c.error;
    };
    expect(refuse({ name: "bill.pdf", type: "application/pdf", size: 0 })).toMatch(/empty/);
    expect(refuse({ name: "bill.pdf", type: "application/pdf", size: 20 * 1024 * 1024 })).toMatch(/20\.0 MB/);
    expect(refuse({ name: "bill.docx", type: "", size: 10 })).toMatch(/Only PDF, JPG and PNG/);
    expect(refuse({ name: "IMG_1.HEIC", type: "image/heic", size: 10 })).toMatch(/HEIC/);
    expect(refuse({ name: "bill.pdf", type: "application/pdf", size: 10 }, new TextEncoder().encode("<html>"))).toMatch(/isn't one inside/);
  });
});

describe("text recognition output", () => {
  // What Tesseract really returned for two made-up specimen bills: a slightly crooked scan of the
  // PITC-style layout, and an image of the K-Electric-style one.
  const load = (name: string) => (JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8")) as { tokens: Token[] }).tokens;

  it("reads a crooked scan, flagging what the recogniser was unsure of", () => {
    const r = readBill(load("ocr-pitc-scan.json"), NOW);
    expect(r.disco.value).toBe("LESCO");
    expect(r.sanctionedLoad.value).toBe(3);
    expect(r.billMonth.value).toEqual({ year: 2026, month: 7 });
    expect(r.units.value).toBe(301);
    expect(r.multiplier.value).toBe(1);
    expect(r.payable.value).toBe(14990);
    expect(r.dueDate.value).toBe("2026-08-07");
    expect(r.history).toHaveLength(6);
    // The reference number came out garbled ("U" read as "0"): it must be marked, not trusted.
    expect(r.reference.confidence).toBeLessThan(CHECK_BELOW);
  });

  it("reads labels beside values from an image", () => {
    const r = readBill(load("ocr-ke-photo.json"), NOW);
    expect([r.disco.value, r.sanctionedLoad.value, r.units.value, r.peakUnits.value, r.offpeakUnits.value, r.payable.value]).toEqual(["K-Electric", 5, 714, 262, 452, 37689]);
  });
});
