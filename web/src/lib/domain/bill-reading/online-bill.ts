// The online bill: the page the companies' bill website shows (GEPCO's, for one), saved or printed
// as a PDF. Its layout never changes, so instead of hunting for labels across the whole page, every
// value is read from its own box. The four dark section headers ("CONSUMER DETAIL", "METER INFO",
// "BILL CHARGES BREAKDOWN", "BILL HISTORY") place the layout on the page, whatever size or margins
// it was printed with. The name and address box is never read.
//
// The bill repeats and totals a lot (the units against the meter readings, the charges against the
// grand total, the bar-code line against the boxes), and those agreements decide how sure each value
// is: a value two parts of the bill agree on is marked read, one they don't agree on is marked
// "check this".

import { findLabel, toLines, type Line } from "./layout";
import { compact, levenshtein, parseConsumerId, parseDate, parseKw, parseMoney, parseMonthYear, parseNumberText, parseReference, parseTariff } from "./text";
import { missing, type BillReading, type Charge, type Field, type HistoryRow, type MonthYear, type Token } from "./types";

// --- the layout -----------------------------------------------------------------------------------

/** Positions are in pixels of the reference page drawn 2 pixels to the point (A4 is 1191 × 1684). */
type Rect = readonly [x0: number, y0: number, x1: number, y1: number];

export type Section = "consumer" | "meter" | "charges" | "history";

/**
 * Labels that start a line in each section, and where they sit on the reference page (left edge,
 * middle). Several per section: the white-on-navy headers aren't always recognised, the labels
 * under them nearly always are.
 */
const ANCHORS: { section: Section; label: string; x: number; y: number }[] = [
  { section: "consumer", label: "CONSUMER DETAIL", x: 94, y: 199.5 },
  { section: "consumer", label: "REFERENCE NO", x: 79.3, y: 224.3 },
  { section: "consumer", label: "CONSUMER ID", x: 79.3, y: 267.1 },
  { section: "meter", label: "METER INFO", x: 82.8, y: 420.3 },
  { section: "meter", label: "METER NO", x: 75.1, y: 444 },
  { section: "charges", label: "BILL CHARGES BREAKDOWN", x: 78.6, y: 522 },
  { section: "charges", label: "TOTAL ELECTRICITY CHARGES", x: 76.5, y: 545.4 },
  { section: "charges", label: "CURRENT BILL", x: 76.5, y: 639.6 },
  { section: "history", label: "BILL HISTORY", x: 77.9, y: 899.2 },
  { section: "history", label: "MONTH STATUS UNITS", x: 76.5, y: 922 },
  { section: "history", label: "DEFERRED AMOUNT", x: 79.3, y: 1091 },
];

const SECTIONS: Section[] = ["consumer", "meter", "charges", "history"];

/**
 * How a box is read by text recognition: one line or a block of lines, and which characters it
 * can hold ("digits" and "date" boxes are read with only those characters allowed).
 */
export type ZoneKind = "line" | "block";
export type ZoneChars = "digits" | "date" | "any";

export interface Zone {
  section: Section;
  rect: Rect;
  kind: ZoneKind;
  chars: ZoneChars;
}

const zone = (section: Section, rect: Rect, kind: ZoneKind = "line", chars: ZoneChars = "any"): Zone => ({ section, rect, kind, chars });

export const ZONES = {
  reference: zone("consumer", [72, 232, 250, 256], "line", "digits"),
  consumerId: zone("consumer", [72, 280, 250, 298], "line", "digits"),
  category: zone("consumer", [428, 233, 600, 253]),
  status: zone("consumer", [428, 274, 600, 305], "block"),
  tariffCategory: zone("consumer", [428, 330, 600, 348]),
  load: zone("consumer", [604, 233, 780, 253], "line", "digits"),
  mdi: zone("consumer", [604, 274, 780, 294], "line", "digits"),
  tariff: zone("consumer", [604, 313, 780, 333]),
  billMonth: zone("consumer", [826, 198, 1122, 219], "line", "date"),
  readingDate: zone("consumer", [826, 256, 972, 272], "line", "date"),
  issueDate: zone("consumer", [976, 256, 1122, 272], "line", "date"),
  dueDate: zone("consumer", [826, 288, 1122, 305], "line", "date"),
  payable: zone("consumer", [826, 362, 968, 388], "line", "digits"),
  lateTill: zone("consumer", [918, 425, 1018, 449], "line", "digits"),
  lateAfter: zone("consumer", [1022, 425, 1122, 449], "line", "digits"),
  payableTill: zone("consumer", [918, 485, 1018, 520], "block"),
  payableAfter: zone("consumer", [1022, 485, 1122, 520], "block"),
  mf: zone("meter", [212, 452, 350, 470], "line", "digits"),
  previous: zone("meter", [354, 457, 494, 476], "line", "digits"),
  present: zone("meter", [498, 457, 634, 476], "line", "digits"),
  units: zone("meter", [640, 452, 780, 470], "line", "digits"),
  chargesLeft: zone("charges", [72, 535, 422, 702], "block"),
  chargesRight: zone("charges", [426, 535, 778, 702], "block"),
  grandTotal: zone("charges", [72, 726, 778, 746]),
  historyLeft: zone("history", [72, 939, 422, 1079], "block"),
  historyRight: zone("history", [426, 939, 778, 1079], "block"),
  deferred: zone("history", [72, 1082, 422, 1100]),
  outstanding: zone("history", [426, 1082, 778, 1100]),
  barcode: zone("history", [760, 1200, 1124, 1218]),
  idStub: zone("history", [930, 1236, 1124, 1256], "line", "digits"),
  referenceStub: zone("history", [930, 1274, 1124, 1294], "line", "digits"),
} as const satisfies Record<string, Zone>;

export type ZoneKey = keyof typeof ZONES;
export const ZONE_KEYS = Object.keys(ZONES) as ZoneKey[];

// --- finding the layout on a page -----------------------------------------------------------------

/** Where the layout sits on a page: page = scale × template + offset (each section has its own top). */
export interface Placement {
  page: number;
  scale: number;
  dx: number;
  dy: Record<Section, number>;
  /** Sections whose labels were found: all four, or three. */
  found: Section[];
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Whether these words are an online bill, and where its layout sits: at least four of the labels,
 * from three of the four sections, spaced on the page as they are on the bill.
 */
export function findOnlineBill(tokens: Token[]): Placement | null {
  const lines = toLines(tokens);
  for (const page of [...new Set(lines.map((l) => l.page))]) {
    const onPage = lines.filter((l) => l.page === page);
    let hits: { section: Section; tx: number; ty: number; px: number; py: number }[] = [];
    for (const a of ANCHORS) {
      // The label starts its line (an icon may come first). The topmost: the stub repeats some lower down.
      const found = findLabel(onPage, a.label)
        .filter((h) => h.start <= 1)
        .sort((p, q) => p.box.y0 - q.box.y0)[0];
      if (found) hits.push({ section: a.section, tx: a.x, ty: a.y, px: found.box.x0, py: (found.box.y0 + found.box.y1) / 2 });
    }
    if (hits.length < 4) continue;
    // The scale: the middle of the slopes between labels far enough apart to measure it.
    const slopes: number[] = [];
    for (let i = 0; i < hits.length; i++) {
      for (let j = i + 1; j < hits.length; j++) {
        if (Math.abs(hits[i].ty - hits[j].ty) > 150) slopes.push((hits[i].py - hits[j].py) / (hits[i].ty - hits[j].ty));
      }
    }
    if (!slopes.length) continue;
    const scale = median(slopes);
    if (!(scale > 0)) continue;
    // Labels that don't sit where the others say are misreads: drop them.
    const dxAll = median(hits.map((h) => h.px - scale * h.tx));
    hits = hits.filter((h) => Math.abs(h.px - scale * h.tx - dxAll) <= 15 * scale);
    const dyOf = (section: Section) => {
      const ds = hits.filter((h) => h.section === section).map((h) => h.py - scale * h.ty);
      return ds.length ? median(ds) : null;
    };
    hits = hits.filter((h) => Math.abs(h.py - scale * h.ty - dyOf(h.section)!) <= 8 * scale);
    const found = SECTIONS.filter((sec) => hits.some((h) => h.section === sec));
    if (hits.length < 4 || found.length < 3) continue;
    // Sections stack down the page: one sits no higher than the one above it says.
    const dy = {} as Record<Section, number>;
    let last: number | null = null;
    for (const sec of SECTIONS) {
      const d = dyOf(sec);
      if (d != null && last != null && d < last - 10 * scale) return null;
      dy[sec] = d ?? last ?? Number.NaN;
      if (d != null) last = d;
    }
    // A section missing at the top takes the one below's.
    for (let i = SECTIONS.length - 2; i >= 0; i--) if (Number.isNaN(dy[SECTIONS[i]])) dy[SECTIONS[i]] = dy[SECTIONS[i + 1]];
    return { page, scale, dx: median(hits.map((h) => h.px - scale * h.tx)), dy, found };
  }
  return null;
}

/** A zone's box on the page, in the page's own units. */
export function zoneBox(p: Placement, key: ZoneKey): { x: number; y: number; w: number; h: number } {
  const z = ZONES[key];
  const [x0, y0, x1, y1] = z.rect;
  return { x: p.dx + p.scale * x0, y: p.dy[z.section] + p.scale * y0, w: p.scale * (x1 - x0), h: p.scale * (y1 - y0) };
}

/** For a PDF with real text: the words whose centres fall in each zone. */
export function zonesFromWords(tokens: Token[], p: Placement): Record<ZoneKey, Token[]> {
  const out = {} as Record<ZoneKey, Token[]>;
  for (const key of ZONE_KEYS) {
    const b = zoneBox(p, key);
    out[key] = tokens.filter((t) => {
      if (t.page !== p.page) return false;
      const cx = t.x + t.w / 2;
      const cy = t.y + t.h / 2;
      return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
    });
  }
  return out;
}

// --- reading the boxes ----------------------------------------------------------------------------

const SURE = 0.97;
const UNSURE = 0.6;

function conf(tokens: Token[]): number {
  if (!tokens.length) return 0;
  return Math.min(...tokens.map((t) => t.conf ?? 1));
}

function read<T>(value: T, raw: string, tokens: Token[], note: string | null = null): Field<T> {
  // Clean printed text reads at 0.9 and up; below that the box is worth a look.
  const c = conf(tokens);
  return { value, raw, source: "extracted", confidence: c >= 0.85 ? 0.9 : Math.max(UNSURE, c), note };
}

function sure<T>(f: Field<T>, note?: string | null): Field<T> {
  return f.value == null ? f : { ...f, confidence: Math.max(f.confidence, SURE), note: note === undefined ? f.note : note };
}

function doubt<T>(f: Field<T>, note: string): Field<T> {
  return f.value == null ? f : { ...f, confidence: Math.min(f.confidence, UNSURE), note };
}

/** Words on one line, left to right, with stray marks dropped. */
function words(tokens: Token[]): Token[] {
  return [...tokens].sort((a, b) => a.x - b.x).filter((t) => /[A-Za-z0-9]/.test(t.text));
}

/** The text of a box, line by line. */
function textOf(tokens: Token[]): string {
  return toLines(tokens)
    .map((l) => words(l.tokens).map((t) => t.text).join(" "))
    .filter(Boolean)
    .join(" ");
}

/** The first number in a box: "2", "6,659", "24783". */
function numberIn(tokens: Token[]): Field<number> {
  for (const t of words(tokens)) {
    const n = parseNumberText(t.text.replace(/[^0-9,.\-]/g, ""));
    if (n) return read(n.value, t.text, [t], n.fixed ? "Some characters were read as digits. Check it." : null);
  }
  return missing();
}

function lastNumberIn(tokens: Token[]): Field<number> {
  const ws = words(tokens).reverse();
  for (const t of ws) {
    const n = parseNumberText(t.text);
    if (n) return read(n.value, t.text, [t]);
  }
  return missing();
}

function dateIn(tokens: Token[]): Field<string> {
  const ws = words(tokens);
  for (let i = 0; i < ws.length; i++) {
    const p = parseDate(ws.slice(i));
    if (p) return read(p.value, p.raw, ws.slice(i, i + p.used));
  }
  return missing();
}

function monthIn(tokens: Token[]): Field<MonthYear> {
  const ws = words(tokens);
  for (let i = 0; i < ws.length; i++) {
    const p = parseMonthYear(ws.slice(i));
    if (p) return read(p.value, p.raw, ws.slice(i, i + p.used));
  }
  return missing();
}

/** Text recognition sometimes runs the reference's groups together or splits them: the digits decide. */
function referenceIn(tokens: Token[]): Field<string> {
  const ws = words(tokens);
  const p = parseReference(ws);
  const digits = ws.map((t) => t.text.replace(/\D/g, "")).join("");
  // A 14-digit reference is printed in groups of 2, 5 and 7, which the boxes' text may run together.
  if (digits.length === 14) return read(`${digits.slice(0, 2)} ${digits.slice(2, 7)} ${digits.slice(7)}`, textOf(ws), ws);
  if (p) return read(p.value, p.raw, ws.slice(0, p.used));
  return missing();
}

const CLASSES: [string, string][] = [
  ["UNPROTECTED", "unprotected"],
  ["PROTECTED", "protected"],
  ["LIFELINE", "lifeline"],
  ["PREPAID", "prepaid"],
];

/** "Unprotected", "Protected", "Lifeline": the class the bill charges at. */
function classIn(tokens: Token[]): Field<string> {
  const word = compact(textOf(tokens));
  if (!word) return missing();
  // The nearest class, and only if no other is as near: PROTECTED and UNPROTECTED differ by two letters.
  const ranked = CLASSES.map(([label, value]) => ({ value, d: levenshtein(word, label, 3) })).sort((a, b) => a.d - b.d);
  if (ranked[0].d <= 1 && ranked[1].d > ranked[0].d) return read(ranked[0].value, textOf(tokens), tokens);
  return missing(`Read as “${textOf(tokens)}”, which isn't a class the planner knows.`);
}

function textIn(tokens: Token[]): Field<string> {
  const t = textOf(tokens);
  return t ? read(t, t, tokens) : missing();
}

// --- charges --------------------------------------------------------------------------------------

const CHARGE_LINES: { key: string; label: string; labels: string[] }[] = [
  { key: "electricity", label: "Electricity charges", labels: ["TOTAL ELECTRICITY CHARGES"] },
  { key: "subsidy", label: "Subsidy", labels: ["SUBSIDIES", "SUBSIDY"] },
  { key: "net_electricity", label: "Net electricity charges", labels: ["NET ELECTRICITY CHARGES"] },
  { key: "taxes", label: "Taxes", labels: ["TAXES"] },
  { key: "current_bill", label: "Current bill", labels: ["CURRENT BILL"] },
  { key: "arrears", label: "Arrears", labels: ["ARREARS"] },
  { key: "installment", label: "Instalment", labels: ["INSTALLMENT", "INSTALMENT"] },
  { key: "adjustments", label: "Adjustments", labels: ["ADJUSTMENTS"] },
  { key: "we_credit", label: "W.E. credit", labels: ["WE CREDIT"] },
  { key: "lock_open_credit", label: "Lock open credit", labels: ["LOCK OPEN CREDIT"] },
  { key: "fpa", label: "Fuel charges adjustment (FFCA)", labels: ["TOTAL FFCA", "FFCA"] },
];

interface ChargeLine {
  key: string;
  label: string;
  amount: number;
  raw: string;
  conf: number;
  percent: number | null;
}

/** Each line of a charges box: its label (one the bill is known to print, or whatever it says) and the amount at its right. */
function chargeLines(tokens: Token[]): ChargeLine[] {
  const out: ChargeLine[] = [];
  for (const line of toLines(tokens)) {
    const ws = words(line.tokens);
    if (!ws.length) continue;
    const amountAt = [...ws.keys()].reverse().find((i) => parseMoney([ws[i]]) !== null);
    if (amountAt == null) continue;
    const known = CHARGE_LINES.find((c) => c.labels.some((l) => findLabel([{ ...line, tokens: ws }], l).some((h) => h.start <= 1 && h.end < amountAt)));
    // Words before the amount, up to the Urdu label (read as junk): the English label.
    const labelWords = ws.slice(0, amountAt).filter((t) => /^[A-Za-z][A-Za-z.&/-]+$/.test(t.text));
    const percent = ws.slice(0, amountAt).map((t) => /^(\d{1,3}\.\d{1,2})%?$/.exec(t.text)).find(Boolean);
    const label = known?.label ?? labelWords.map((t) => t.text).join(" ");
    if (!label) continue;
    out.push({
      key: known?.key ?? `other_${compact(label).toLowerCase()}`,
      label,
      amount: parseMoney([ws[amountAt]])!.value,
      raw: textOf(ws),
      conf: conf([ws[amountAt]]),
      percent: percent ? Number(percent[1]) : null,
    });
  }
  return out;
}

// --- history --------------------------------------------------------------------------------------

/** Rows of a history box: month, perhaps a status ("EX"), units, bill, payment. */
function historyRows(tokens: Token[]): (HistoryRow & { payment: number | null; conf: number })[] {
  const out: (HistoryRow & { payment: number | null; conf: number })[] = [];
  for (const line of toLines(tokens)) {
    const ws = words(line.tokens);
    const m = parseMonthYear(ws);
    if (!m) continue;
    const numbers = ws.slice(m.used).filter((t) => /\d/.test(t.text)).map((t) => ({ t, n: parseNumberText(t.text) }));
    if (numbers.some((x) => !x.n) || numbers.length < 2) continue;
    const [units, bill, payment] = numbers.map((x) => x.n!.value);
    if (!Number.isInteger(units) || units < 0 || units > 100_000) continue;
    out.push({ ...m.value, units, amount: bill, payment: payment ?? null, raw: textOf(ws), conf: conf(numbers.map((x) => x.t)) });
  }
  return out;
}

// --- the bar-code line ----------------------------------------------------------------------------

interface BarcodeLine {
  month: MonthYear | null;
  reference: string | null;
  payable: number | null;
  dueDate: string | null;
  payableAfter: number | null;
}

/** "NOV 26 - 13 12211 2766802 - 000006659 - 08 DEC 26 - 000006906 - 111226 - 6": the bill, once more. */
export function readBarcodeLine(tokens: Token[]): BarcodeLine | null {
  const text = toLines(tokens)
    .map((l) => l.tokens.map((t) => t.text).join(" "))
    .join(" ")
    .toUpperCase();
  // The month first, unless it was misread: the rest of the line still counts.
  const m = /(?:([A-Z0-9]{3})\s*-?\s*(\d{2})\s*-\s*)?(\d{2}\s*\d{5}\s*\d{7})\s*-\s*0*(\d+)\s*-\s*(\d{1,2}\s*[A-Z0-9]{3}\s*\d{2})\s*-\s*0*(\d+)/.exec(text);
  if (!m) return null;
  const fake = (s: string) => s.split(/\s+/).map((t, i) => ({ text: t, x: i, y: 0, w: 1, h: 1, page: 1 }));
  const month = m[1] ? parseMonthYear(fake(`${m[1]} ${m[2]}`)) : null;
  const digits = m[3].replace(/\D/g, "");
  const due = parseDate(fake(m[5].replace(/^(\d{1,2})\s*([A-Z0-9]{3})\s*(\d{2})$/, "$1 $2 $3")));
  return {
    month: month?.value ?? null,
    reference: digits.length === 14 ? `${digits.slice(0, 2)} ${digits.slice(2, 7)} ${digits.slice(7)}` : null,
    payable: Number(m[4]),
    dueDate: due?.value ?? null,
    payableAfter: Number(m[6]),
  };
}

// --- putting it together --------------------------------------------------------------------------

const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;
const sameMonth = (a: MonthYear, b: MonthYear) => a.year === b.year && a.month === b.month;

/** Read an online bill from its boxes. The company comes from the whole page (its header). */
export function readOnlineBill(z: Record<ZoneKey, Token[]>, disco: Field<string>): BillReading {
  // Connection
  const reference0 = referenceIn(z.reference);
  const idIn = (tokens: Token[]) => {
    const ws = words(tokens);
    const p = parseConsumerId(ws.length > 1 ? [{ ...ws[0], text: ws.map((t) => t.text).join("") }] : ws);
    return p ? read(p.value, p.raw, ws) : missing<string>();
  };
  let consumerId0 = idIn(z.consumerId);
  const idStub = idIn(z.idStub);
  if (consumerId0.value && idStub.value) consumerId0 = consumerId0.value === idStub.value ? sure(consumerId0) : doubt(consumerId0, `The bank stub reads ${idStub.value}. Check which is right.`);
  else if (!consumerId0.value && idStub.value) consumerId0 = { ...idStub, note: "Read from the bank stub at the bottom of the bill." };
  const tariff = (() => {
    const ws = words(z.tariff);
    const joined = ws.map((t) => t.text).join("");
    const p = parseTariff([{ ...(ws[0] ?? { x: 0, y: 0, w: 0, h: 0, page: 1 }), text: joined }]);
    return p ? read(p.value.toUpperCase(), joined, ws) : missing<string>();
  })();
  const loadField = (() => {
    const ws = words(z.load);
    const p = parseKw(ws);
    return p && p.value > 0 && p.value <= 1000 ? read(p.value, p.raw, ws.slice(0, p.used)) : missing<number>();
  })();
  const mdi = numberIn(z.mdi);

  // Dates and amounts in the right-hand column
  let billMonth = monthIn(z.billMonth);
  let dueDate = dateIn(z.dueDate);
  const readingDate = dateIn(z.readingDate);
  const issueDate = dateIn(z.issueDate);
  let payable = numberIn(z.payable);
  let payableAfter = lastNumberIn(z.payableAfter);
  const payableTill = lastNumberIn(z.payableTill);
  let lateSurcharge = numberIn(z.lateTill);
  const lateAfter = numberIn(z.lateAfter);

  // Meter
  let previousReading = numberIn(z.previous);
  let presentReading = numberIn(z.present);
  let multiplier = numberIn(z.mf);
  let units = numberIn(z.units);

  // A lone "1" in the MF box is easy to miss; when the readings give the units without it, it's 1.
  if (multiplier.value == null && previousReading.value != null && presentReading.value != null && units.value != null && presentReading.value - previousReading.value === units.value) {
    multiplier = { value: 1, raw: null, source: "calculated", confidence: 0.95, note: "The readings give the units as they are, so the factor is 1." };
  }
  const mf = multiplier.value ?? 1;
  if (previousReading.value != null && presentReading.value != null && units.value != null) {
    if (near((presentReading.value - previousReading.value) * mf, units.value, Math.max(1, units.value * 0.01))) {
      const why = "The meter readings and the units agree.";
      units = sure(units, why);
      previousReading = sure(previousReading);
      presentReading = sure(presentReading);
      multiplier = sure(multiplier);
    } else {
      units = doubt(units, `The meter readings give ${Math.round((presentReading.value - previousReading.value) * mf)} units, not ${units.value}. Check the readings and the units.`);
    }
  } else if (units.value == null && previousReading.value != null && presentReading.value != null && presentReading.value >= previousReading.value) {
    units = { value: (presentReading.value - previousReading.value) * mf, raw: null, source: "calculated", confidence: 0.8, note: "Worked out from the meter readings." };
  }

  // Charges, and whether they add up
  const lines = [...chargeLines(z.chargesLeft), ...chargeLines(z.chargesRight)];
  const amount = (key: string) => lines.find((l) => l.key === key)?.amount ?? null;
  let grandTotal = lastNumberIn(z.grandTotal);
  const elec = amount("electricity");
  const subsidy = amount("subsidy");
  const net = amount("net_electricity");
  const taxes = amount("taxes");
  const current = amount("current_bill");
  const sums: { ok: boolean; keys: string[] }[] = [];
  if (elec != null && subsidy != null && net != null) sums.push({ ok: near(elec - subsidy, net, 2), keys: ["electricity", "subsidy", "net_electricity"] });
  if (net != null && taxes != null && current != null) sums.push({ ok: near(net + taxes, current, 2), keys: ["net_electricity", "taxes", "current_bill"] });
  if (current != null && grandTotal.value != null) {
    const extra = ["arrears", "installment", "adjustments", "fpa"].reduce((s, k) => s + (amount(k) ?? 0), 0) - (amount("we_credit") ?? 0) - (amount("lock_open_credit") ?? 0);
    const ok = near(current + extra, grandTotal.value, 2);
    sums.push({ ok, keys: ["current_bill", "arrears", "installment", "adjustments", "fpa", "we_credit", "lock_open_credit"] });
    grandTotal = ok ? sure(grandTotal) : doubt(grandTotal, "The charges on the bill don't add up to this total as read. Check the total and the charges.");
  }
  const checked = new Set(sums.filter((s) => s.ok).flatMap((s) => s.keys));
  const wrong = new Set(sums.filter((s) => !s.ok).flatMap((s) => s.keys));
  const charges: Charge[] = lines.map((l) => ({
    key: l.key,
    label: l.percent != null ? `${l.label} (${l.percent}% of the current bill)` : l.label,
    amount: l.amount,
    raw: l.raw,
    confidence: wrong.has(l.key) ? UNSURE : checked.has(l.key) || l.conf >= 0.85 ? (checked.has(l.key) ? SURE : 0.9) : UNSURE,
  }));
  for (const [key, label] of [
    ["deferred", "Deferred amount"],
    ["outstanding", "Outstanding instalments"],
  ] as const) {
    // These boxes are usually empty: a lone mark in the Urdu label isn't an amount.
    const n = lastNumberIn(z[key].filter((t) => (t.conf ?? 1) >= 0.85));
    if (n.value != null && n.value !== 0) charges.push({ key, label, amount: n.value, raw: n.raw ?? "", confidence: n.confidence });
  }

  // The bar-code line repeats the month, reference, amounts and due date.
  const bar = readBarcodeLine(z.barcode);
  let reference = reference0;
  // The reference is printed three times: in its box, on the bank stub and in the bar-code line.
  const stub = referenceIn(z.referenceStub);
  const votes = [reference0.value, stub.value, bar?.reference ?? null].filter((v): v is string => v != null && compact(v).length === 14);
  const winner = votes.find((v) => votes.filter((w) => compact(w) === compact(v)).length >= 2);
  if (winner) {
    reference = { value: winner, raw: reference0.raw ?? stub.raw, source: "extracted", confidence: SURE, note: null };
  } else if (votes.length && compact(reference0.value ?? "").length !== 14) {
    reference = { value: votes[0], raw: stub.raw ?? textOf(z.barcode), source: "extracted", confidence: 0.85, note: "Read from the bank stub at the bottom of the bill." };
  }
  if (bar) {
    if (bar.month && billMonth.value) billMonth = sameMonth(bar.month, billMonth.value) ? sure(billMonth) : doubt(billMonth, "The bar-code line gives a different month. Check the bill month.");
    else if (bar.month && !billMonth.value) billMonth = { value: bar.month, raw: textOf(z.barcode), source: "extracted", confidence: 0.85, note: "Read from the line under the bar code." };
    if (!winner && reference.value && votes.length > 1) reference = doubt(reference, "The reference number reads differently in different places on the bill. Check it.");
    if (bar.dueDate && dueDate.value) dueDate = bar.dueDate === dueDate.value ? sure(dueDate) : doubt(dueDate, "The bar-code line gives a different due date. Check it.");
  }

  // The amount payable: the big figure, the grand total and the bar-code line should all agree.
  const payableSources = [payable.value, grandTotal.value, bar?.payable ?? null].filter((v): v is number => v != null);
  if (payable.value == null && grandTotal.value != null) payable = { ...grandTotal, note: "Read from the grand total." };
  if (payable.value != null) {
    const agree = payableSources.filter((v) => near(v, payable.value!)).length;
    if (agree >= 2) payable = sure(payable);
    else if (payableSources.length >= 2) payable = doubt(payable, `Different amounts were read for the amount payable (${payableSources.join(", ")}). Check it against the bill.`);
  }

  // Paying late: the first amount is the payable plus the first surcharge (and the bar-code line
  // repeats it); the final one adds the second surcharge instead.
  if (payable.value != null && payableTill.value != null && lateSurcharge.value != null && near(payable.value + lateSurcharge.value, payableTill.value)) {
    lateSurcharge = sure(lateSurcharge);
  }
  if (payable.value != null && payableAfter.value != null && lateAfter.value != null) {
    payableAfter = near(payable.value + lateAfter.value, payableAfter.value)
      ? sure(payableAfter)
      : doubt(payableAfter, `The amount within the due date plus the surcharge (${payable.value} + ${lateAfter.value}) isn't this amount. Check it.`);
  }
  if (bar?.payableAfter != null && payableTill.value != null && !near(bar.payableAfter, payableTill.value)) {
    lateSurcharge = doubt(lateSurcharge, "The bar-code line gives a different amount after the due date. Check the surcharge.");
  }

  if (lateSurcharge.value != null && lateSurcharge.value > 0) {
    charges.push({ key: "late_surcharge_if_late", label: "Late payment surcharge (only if paid late)", amount: lateSurcharge.value, raw: lateSurcharge.raw ?? "", confidence: lateSurcharge.confidence });
  }

  // History, newest first, and checked against the bill month.
  const rows = [...historyRows(z.historyLeft), ...historyRows(z.historyRight)];
  const history: HistoryRow[] = [...new Map(rows.map((r) => [r.year * 12 + r.month, r])).values()]
    .sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month))
    .map(({ year, month, units: u, amount: a, raw }) => ({ year, month, units: u, amount: a, raw }));

  // The status box: "Pro-Rata Consumption", "Normal", perhaps "Outstanding Units : 8".
  const statusText = textOf(z.status);
  const status = statusText ? read(statusText, statusText, z.status) : missing<string>();
  const proRata = /PRO.?RATA/i.test(statusText);
  if (proRata && units.value != null) {
    units = { ...units, note: [units.note, "This month was billed pro-rata: the units are scaled to a standard billing period, not just the meter difference."].filter(Boolean).join(" ") };
  }

  return {
    disco,
    reference,
    consumerId: consumerId0,
    tariff,
    sanctionedLoad: loadField,
    billMonth,
    units,
    peakUnits: missing(),
    offpeakUnits: missing(),
    exportUnits: missing(),
    previousReading,
    presentReading,
    multiplier,
    mdi: mdi.value != null && mdi.value > 0 ? mdi : missing(),
    monthlyAverage:
      history.length >= 3
        ? { value: Math.round(history.reduce((s, r) => s + r.units, 0) / history.length), raw: null, source: "calculated", confidence: 0.9, note: `Average of the ${history.length} months in the bill's history.` }
        : missing(),
    variableCharges: missing(),
    fixedCharges: missing(),
    unitRate:
      elec != null && units.value
        ? { value: Math.round((elec / units.value) * 100) / 100, raw: null, source: "calculated", confidence: 0.9, note: "Electricity charges divided by units: an average, as slabs price units differently." }
        : missing(),
    payable,
    dueDate,
    consumerClass: classIn(z.category),
    tariffCategory: textIn(z.tariffCategory),
    readingDate,
    issueDate,
    payableAfter,
    billStatus: status,
    charges,
    history,
    layout: "online",
  };
}

/** Lines of a zone, for debugging and tests. */
export function zoneText(tokens: Token[]): string[] {
  return toLines(tokens).map((l: Line) => textOf(l.tokens));
}
