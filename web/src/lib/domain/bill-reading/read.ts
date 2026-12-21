// Turns the words on a bill into its fields. Layouts differ between companies, so each field is
// looked for under several labels, beside or below the label, and every value is checked against
// what that field can hold. Nothing is guessed: a field that can't be found is left empty, and one
// found twice with different values is flagged for the person to check.

import { belowTokens, findLabel, inlineTokens, toLines, type LabelHit, type Line } from "./layout";
import { compact, fixLetters, parseConsumerId, parseDate, parseInteger, parseKw, parseMoney, parseMonthYear, parseNumber, parseReference, parseTariff, type Parsed } from "./text";
import { readOnlineBill, type ZoneKey } from "./online-bill";
import { missing, type BillReading, type Charge, type Field, type HistoryRow, type MonthYear, type Token } from "./types";

type Parser<T> = (tokens: Token[]) => Parsed<T> | null;

interface Spec<T> {
  labels: [string, number][];
  parse: Parser<T>;
  valid: (value: T) => boolean;
  /** Skip a label when one of these words comes straight after it ("payable AFTER due date"). */
  notBefore?: string[];
  /** Skip a label when one of these words comes straight before it ("payable WITHIN due date"). */
  notAfter?: string[];
  /** Generic labels ("UNITS") also head tables of months: don't read a month row as the value. */
  skipMonthRows?: boolean;
  note?: (label: string) => string | null;
}

interface Candidate<T> {
  value: T;
  raw: string;
  score: number;
  label: string;
}

const between = (lo: number, hi: number) => (v: number) => Number.isFinite(v) && v >= lo && v <= hi;

function confidenceOf(tokens: Token[]): number {
  if (!tokens.length) return 1;
  return tokens.reduce((sum, t) => sum + (t.conf ?? 1), 0) / tokens.length;
}

function tokenAfter(lines: Line[], hit: LabelHit): string {
  return compact(lines[hit.line].tokens[hit.end + 1]?.text ?? "");
}

function tokenBefore(lines: Line[], hit: LabelHit): string {
  return compact(lines[hit.line].tokens[hit.start - 1]?.text ?? "");
}

function startsWithMonth(line: Line): boolean {
  return parseMonthYear(line.tokens) !== null;
}

function candidates<T>(lines: Line[], spec: Spec<T>): Candidate<T>[] {
  const out: Candidate<T>[] = [];
  for (const [label, weight] of spec.labels) {
    for (const hit of findLabel(lines, label)) {
      if (spec.notBefore?.includes(tokenAfter(lines, hit))) continue;
      if (spec.notAfter?.includes(tokenBefore(lines, hit))) continue;
      const base = weight * (1 - 0.1 * hit.distance);
      const inline = inlineTokens(lines, hit);
      const p = spec.parse(inline);
      if (p && spec.valid(p.value)) {
        out.push({ value: p.value, raw: p.raw, label, score: base * confidenceOf(inline.slice(0, p.used)) * (p.fixed ? 0.7 : 1) });
        continue;
      }
      const rows = belowTokens(lines, hit, spec.skipMonthRows ? 1 : 2);
      for (let k = 0; k < rows.length; k++) {
        const row = rows[k].tokens;
        if (spec.skipMonthRows && startsWithMonth(lines[rows[k].line])) break;
        const q = spec.parse(row);
        if (q && spec.valid(q.value)) {
          out.push({ value: q.value, raw: q.raw, label, score: base * 0.95 * (k === 0 ? 1 : 0.9) * confidenceOf(row.slice(0, q.used)) * (q.fixed ? 0.7 : 1) });
          break;
        }
      }
    }
  }
  return out;
}

function same<T>(a: T, b: T): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
  return JSON.stringify(a) === JSON.stringify(b);
}

function show(value: unknown): string {
  if (value && typeof value === "object" && "month" in value && "year" in value) {
    const m = value as MonthYear;
    return `${String(m.month).padStart(2, "0")}/${m.year}`;
  }
  return String(value);
}

/**
 * The best candidate for a field. `confirms` is an independent check (meter readings that give the
 * units, say): a candidate that passes it beats ones that don't, and is trusted more.
 */
function pick<T>(lines: Line[], spec: Spec<T>, confirms?: (value: T) => boolean): Field<T> {
  const found = candidates(lines, spec)
    .map((c) => (confirms?.(c.value) ? { ...c, score: Math.max(c.score, 0.95) + 0.2 } : c))
    .sort((a, b) => b.score - a.score);
  if (!found.length) return missing();
  const best = found[0];
  const rival = found.find((c) => !same(c.value, best.value) && c.score >= best.score - 0.08);
  const noteParts = [spec.note?.(best.label) ?? null, rival ? `Also found ${show(rival.value)} (“${rival.raw}”). Check which is right.` : null].filter(Boolean);
  return {
    value: best.value,
    raw: best.raw,
    source: "extracted",
    confidence: Math.min(1, rival ? Math.min(best.score, 0.5) : best.score),
    note: noteParts.length ? noteParts.join(" ") : null,
  };
}

// --- the fields -----------------------------------------------------------------------------------

function specs(now: Date) {
  const thisYear = now.getFullYear();
  const amount = between(-10_000_000, 10_000_000);
  return {
    reference: {
      labels: [
        ["REFERENCE NO", 1],
        ["REFERENCE NUMBER", 1],
        ["REF NO", 0.9],
        ["ACCOUNT NO", 0.85],
        ["ACCOUNT NUMBER", 0.85],
        ["CONTRACT ACCOUNT NO", 0.85],
      ],
      parse: parseReference,
      valid: () => true,
    } satisfies Spec<string>,
    consumerId: {
      labels: [
        ["CONSUMER ID", 1],
        ["CONSUMER NO", 0.9],
        ["CONSUMER NUMBER", 0.9],
        ["CUSTOMER ID", 0.9],
      ],
      parse: parseConsumerId,
      valid: () => true,
    } satisfies Spec<string>,
    tariff: {
      labels: [
        ["TARIFF", 1],
        ["TARIFF CATEGORY", 1],
        ["TARIFF CODE", 1],
      ],
      parse: parseTariff,
      valid: () => true,
    } satisfies Spec<string>,
    sanctionedLoad: {
      labels: [
        ["SANCTIONED LOAD", 1],
        ["SANCTION LOAD", 1],
        ["SANC LOAD", 0.95],
        ["CONNECTED LOAD", 0.8],
        ["LOAD", 0.8],
      ],
      parse: parseKw,
      valid: between(0.1, 1000),
      notBefore: ["SHEDDING", "MANAGEMENT"],
      note: (label: string) => (label === "CONNECTED LOAD" ? "Read from “Connected load”, which these bills use for the sanctioned load." : null),
    } satisfies Spec<number>,
    billMonth: {
      labels: [
        ["BILL MONTH", 1],
        ["BILLING MONTH", 1],
        ["BILLING PERIOD", 0.8],
      ],
      parse: parseMonthYear,
      valid: (v: MonthYear) => v.month >= 1 && v.month <= 12 && v.year >= 2010 && v.year <= thisYear + 1,
    } satisfies Spec<MonthYear>,
    units: {
      labels: [
        ["UNITS CONSUMED", 1],
        ["UNITS BILLED", 1],
        ["BILLED UNITS", 1],
        ["TOTAL UNITS", 0.95],
        ["IMPORT UNITS", 0.95],
        ["UNITS IMPORTED", 0.95],
        ["UNITS", 0.8],
      ],
      parse: parseInteger,
      valid: between(0, 100_000),
      skipMonthRows: true,
      notAfter: ["PEAK", "OFF", "OFFPEAK", "EXPORT", "EXPORTED", "AVERAGE", "AVG", "FREE", "SOLAR"],
      notBefore: ["EXPORTED", "EXPORT"],
    } satisfies Spec<number>,
    exportUnits: {
      labels: [
        ["EXPORT UNITS", 1],
        ["UNITS EXPORTED", 1],
        ["EXPORTED UNITS", 1],
      ],
      parse: parseInteger,
      valid: between(0, 100_000),
    } satisfies Spec<number>,
    previousReading: {
      labels: [
        ["PREVIOUS READING", 1],
        ["PREV READING", 1],
        ["PREVIOUS", 0.8],
      ],
      parse: parseInteger,
      valid: between(0, 99_999_999),
    } satisfies Spec<number>,
    presentReading: {
      labels: [
        ["PRESENT READING", 1],
        ["CURRENT READING", 1],
        ["PRESENT", 0.8],
      ],
      parse: parseInteger,
      valid: between(0, 99_999_999),
    } satisfies Spec<number>,
    multiplier: {
      labels: [
        ["MF", 0.9],
        ["MULTIPLYING FACTOR", 1],
        ["MULTIPLIER", 1],
      ],
      parse: parseNumber,
      valid: between(0.01, 10_000),
    } satisfies Spec<number>,
    mdi: {
      labels: [
        ["MDI", 1],
        ["MAXIMUM DEMAND", 1],
        ["MAX DEMAND", 1],
      ],
      parse: parseKw,
      valid: between(0, 1000),
    } satisfies Spec<number>,
    monthlyAverage: {
      labels: [
        ["AVERAGE UNITS", 1],
        ["AVG UNITS", 1],
        ["MONTHLY AVERAGE", 1],
      ],
      parse: parseNumber,
      valid: between(0, 100_000),
    } satisfies Spec<number>,
    variableCharges: {
      labels: [
        ["VARIABLE CHARGES", 1],
        ["VARIABLE CHARGE", 1],
        ["COST OF ELECTRICITY", 0.95],
        ["ENERGY CHARGES", 0.9],
        ["ENERGY CHARGE", 0.9],
      ],
      parse: parseMoney,
      valid: amount,
    } satisfies Spec<number>,
    fixedCharges: {
      labels: [
        ["FIXED CHARGES", 1],
        ["FIXED CHARGE", 1],
      ],
      parse: parseMoney,
      valid: amount,
    } satisfies Spec<number>,
    payable: {
      labels: [
        ["PAYABLE WITHIN DUE DATE", 1],
        ["AMOUNT PAYABLE WITHIN DUE DATE", 1],
        ["TOTAL AMOUNT PAYABLE", 0.95],
        ["TOTAL PAYABLE", 0.95],
        ["NET PAYABLE", 0.95],
        ["AMOUNT PAYABLE", 0.9],
      ],
      parse: parseMoney,
      valid: amount,
      notBefore: ["AFTER", "WITHIN"],
    } satisfies Spec<number>,
    dueDate: {
      labels: [
        ["DUE DATE", 1],
        ["LAST DATE", 0.75],
      ],
      parse: parseDate,
      valid: () => true,
      notAfter: ["WITHIN", "AFTER", "BY"],
    } satisfies Spec<string>,
  };
}

const CHARGES: { key: string; label: string; labels: string[] }[] = [
  { key: "fpa", label: "Fuel price adjustment", labels: ["FUEL PRICE ADJUSTMENT", "FUEL PRICE ADJ", "FUEL CHARGES ADJUSTMENT", "FUEL ADJUSTMENT", "FPA", "FCA"] },
  { key: "qta", label: "Quarterly tariff adjustment", labels: ["QTR TARIFF ADJ", "QUARTERLY TARIFF ADJUSTMENT", "QTA"] },
  { key: "fc_surcharge", label: "FC surcharge", labels: ["FC SURCHARGE", "FINANCING COST SURCHARGE"] },
  { key: "ed", label: "Electricity duty", labels: ["ELECTRICITY DUTY", "ELEC DUTY", "E DUTY"] },
  { key: "tv", label: "TV fee", labels: ["PTV FEE", "TV FEE"] },
  { key: "gst", label: "GST", labels: ["GENERAL SALES TAX", "SALES TAX", "GST"] },
  { key: "income_tax", label: "Income tax", labels: ["INCOME TAX", "I TAX"] },
  { key: "extra_tax", label: "Extra tax", labels: ["EXTRA TAX"] },
  { key: "further_tax", label: "Further tax", labels: ["FURTHER TAX"] },
  { key: "nj_surcharge", label: "N.J. surcharge", labels: ["NJ SURCHARGE", "NEELUM JHELUM SURCHARGE"] },
  { key: "meter_rent", label: "Meter rent", labels: ["METER RENT"] },
  { key: "service_rent", label: "Service rent", labels: ["SERVICE RENT"] },
  { key: "subsidy", label: "Subsidy", labels: ["SUBSIDIES", "SUBSIDY"] },
  { key: "arrears", label: "Arrears", labels: ["ARREARS", "ARREAR"] },
  { key: "deferred", label: "Deferred amount", labels: ["DEFERRED AMOUNT", "DEFERRED AMT"] },
  { key: "installment", label: "Instalment", labels: ["INSTALLMENT", "INSTALMENT"] },
  { key: "late_surcharge", label: "Late payment surcharge", labels: ["LP SURCHARGE", "LATE PAYMENT SURCHARGE"] },
];

/** Charges are read as rupees beside (or under) their label; zero lines are left out. */
function readCharges(lines: Line[]): Charge[] {
  const out: Charge[] = [];
  for (const c of CHARGES) {
    const spec: Spec<number> = { labels: c.labels.map((l) => [l, 1] as [string, number]), parse: parseMoney, valid: between(-1_000_000, 1_000_000) };
    const f = pick(lines, spec);
    if (f.value != null && Math.abs(f.value) >= 0.5) out.push({ key: c.key, label: c.label, amount: f.value, raw: f.raw ?? "", confidence: f.confidence });
  }
  return out;
}

// --- the company ----------------------------------------------------------------------------------

const DISCOS: { code: string; words: string[]; names: string[] }[] = [
  { code: "LESCO", words: ["LESCO"], names: ["LAHORE ELECTRIC SUPPLY"] },
  { code: "IESCO", words: ["IESCO"], names: ["ISLAMABAD ELECTRIC SUPPLY"] },
  { code: "GEPCO", words: ["GEPCO"], names: ["GUJRANWALA ELECTRIC POWER"] },
  { code: "FESCO", words: ["FESCO"], names: ["FAISALABAD ELECTRIC SUPPLY"] },
  { code: "MEPCO", words: ["MEPCO"], names: ["MULTAN ELECTRIC POWER"] },
  { code: "PESCO", words: ["PESCO"], names: ["PESHAWAR ELECTRIC SUPPLY"] },
  { code: "HESCO", words: ["HESCO"], names: ["HYDERABAD ELECTRIC SUPPLY"] },
  { code: "SEPCO", words: ["SEPCO"], names: ["SUKKUR ELECTRIC POWER"] },
  { code: "QESCO", words: ["QESCO"], names: ["QUETTA ELECTRIC SUPPLY"] },
  { code: "TESCO", words: ["TESCO"], names: ["TRIBAL AREAS ELECTRICITY SUPPLY", "TRIBAL ELECTRIC SUPPLY"] },
  { code: "HAZECO", words: ["HAZECO"], names: ["HAZARA ELECTRIC SUPPLY"] },
  { code: "K-Electric", words: ["KELECTRIC"], names: ["K ELECTRIC"] },
];

/** Every company a bill can come from, as the planner names them. */
export const DISCO_CODES = DISCOS.map((d) => d.code);

export function readDisco(lines: Line[]): Field<string> {
  const score = new Map<string, number>();
  const raw = new Map<string, string>();
  for (const line of lines) {
    for (const t of line.tokens) {
      const word = fixLetters(compact(t.text));
      for (const d of DISCOS) {
        if (d.words.some((w) => word.includes(w))) {
          score.set(d.code, (score.get(d.code) ?? 0) + 1);
          if (!raw.has(d.code)) raw.set(d.code, t.text);
        }
      }
    }
  }
  for (const d of DISCOS) {
    for (const name of d.names) {
      // Company names share words ("ELECTRIC"), so only long names may have a misread letter.
      const hits = findLabel(lines, name, compact(name).length >= 15 ? 1 : 0);
      if (hits.length) {
        score.set(d.code, (score.get(d.code) ?? 0) + 2 * hits.length);
        if (!raw.has(d.code)) raw.set(d.code, name);
      }
    }
  }
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return missing("The company's name wasn't found on the bill.");
  const [code, best] = ranked[0];
  const rival = ranked[1];
  if (rival && rival[1] >= best * 0.6) {
    return { value: code, raw: raw.get(code) ?? code, source: "extracted", confidence: 0.45, note: `Both ${code} and ${rival[0]} appear on the bill. Check which one it is.` };
  }
  return { value: code, raw: raw.get(code) ?? code, source: "extracted", confidence: best >= 2 ? 0.95 : 0.8, note: null };
}

// --- time-of-use rows -----------------------------------------------------------------------------

interface TouRow {
  units: number;
  readings: [number, number] | null;
  multiplier: number | null;
  consistent: boolean | null;
  raw: string;
}

/** Meter tables on time-of-use bills have a PEAK and an OFF PEAK row: readings, perhaps MF, then units. */
function readTouRow(lines: Line[], which: "peak" | "offpeak"): TouRow | null {
  const labels = which === "peak" ? ["PEAK"] : ["OFF PEAK", "OFFPEAK"];
  for (const label of labels) {
    for (const hit of findLabel(lines, label)) {
      if (which === "peak" && ["OFF", "OFFPEAK"].includes(tokenBefore(lines, hit))) continue;
      const after = lines[hit.line].tokens.slice(hit.end + 1);
      if (after[0] && compact(after[0].text) === "UNITS") continue; // "PEAK UNITS 123" is read as a labelled field
      const numbers: number[] = [];
      for (const t of after) {
        const p = parseNumber([t]);
        if (!p) break;
        numbers.push(p.value);
      }
      if (numbers.length < 2) continue;
      const units = numbers[numbers.length - 1];
      if (!(units >= 0 && units <= 100_000) || !Number.isInteger(units)) continue;
      let readings: [number, number] | null = null;
      let multiplier: number | null = null;
      let consistent: boolean | null = null;
      if (numbers.length >= 3) {
        readings = [numbers[0], numbers[1]];
        multiplier = numbers.length >= 4 ? numbers[2] : null;
        consistent = Math.abs((readings[1] - readings[0]) * (multiplier ?? 1) - units) <= Math.max(1, units * 0.01);
      }
      return { units, readings, multiplier, consistent, raw: [label, ...after.slice(0, numbers.length).map((t) => t.text)].join(" ") };
    }
  }
  return null;
}

function touField(row: TouRow | null, labelled: Field<number>): Field<number> {
  if (labelled.value != null) return labelled;
  if (!row) return missing();
  return {
    value: row.units,
    raw: row.raw,
    source: "extracted",
    confidence: row.consistent === false ? 0.55 : row.consistent ? 0.92 : 0.8,
    note: row.consistent === false ? "The readings on this row don't give these units. Check both." : null,
  };
}

// --- history --------------------------------------------------------------------------------------

/** The bill's table of past months, read down (a row a month) or across (a column a month). */
function readHistory(lines: Line[], skip: Set<number>): HistoryRow[] {
  const rows: (HistoryRow & { line: number })[] = [];
  lines.forEach((line, li) => {
    if (skip.has(li)) return;
    const month = parseMonthYear(line.tokens);
    if (!month) return;
    const rest = line.tokens.slice(month.used);
    const units = parseInteger(rest);
    if (!units || units.value < 0 || units.value > 100_000) return;
    const amount = parseMoney(rest.slice(units.used));
    rows.push({ ...month.value, units: units.value, amount: amount ? amount.value : null, raw: line.tokens.map((t) => t.text).join(" "), line: li });
  });
  // Keep the longest run of rows on neighbouring lines: that's the table.
  let best: typeof rows = [];
  let run: typeof rows = [];
  for (const row of rows) {
    if (run.length && row.line - run[run.length - 1].line > 2) run = [];
    run.push(row);
    if (run.length > best.length) best = [...run];
  }
  let found: HistoryRow[] = best.length >= 3 ? best.map((r) => ({ year: r.year, month: r.month, units: r.units, amount: r.amount, raw: r.raw })) : [];

  if (!found.length) found = readHistoryAcross(lines);

  const byMonth = new Map<number, HistoryRow>();
  for (const r of found) if (!byMonth.has(r.year * 12 + r.month)) byMonth.set(r.year * 12 + r.month, r);
  return [...byMonth.values()].sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month)).slice(0, 24);
}

function readHistoryAcross(lines: Line[]): HistoryRow[] {
  for (let li = 0; li < lines.length; li++) {
    const months = lines[li].tokens.map((t) => ({ t, m: parseMonthYear([t]) })).filter((x) => x.m && x.m.used === 1);
    if (months.length < 4) continue;
    const findRow = (label: string) => {
      for (let k = li + 1; k < Math.min(lines.length, li + 5); k++) {
        if (findLabel([lines[k]], label).some((h) => h.start === 0)) return lines[k];
      }
      return null;
    };
    const unitsLine = findRow("UNITS");
    if (!unitsLine) continue;
    const amountLine = findRow("BILL") ?? findRow("AMOUNT");
    const nearest = (line: Line, x: number, parse: (t: Token[]) => Parsed<number> | null) => {
      let bestTok: Token | null = null;
      for (const t of line.tokens) {
        if (!parse([t])) continue;
        if (!bestTok || Math.abs(t.x + t.w / 2 - x) < Math.abs(bestTok.x + bestTok.w / 2 - x)) bestTok = t;
      }
      return bestTok;
    };
    const out: HistoryRow[] = [];
    for (const { t, m } of months) {
      const centre = t.x + t.w / 2;
      const u = nearest(unitsLine, centre, parseInteger);
      if (!u || Math.abs(u.x + u.w / 2 - centre) > t.w * 1.5) continue;
      const a = amountLine ? nearest(amountLine, centre, parseMoney) : null;
      out.push({ ...m!.value, units: parseInteger([u])!.value, amount: a && Math.abs(a.x + a.w / 2 - centre) <= t.w * 1.5 ? parseMoney([a])!.value : null, raw: `${t.text} ${u.text}${a ? ` ${a.text}` : ""}` });
    }
    if (out.length >= 3) return out;
  }
  return [];
}

// --- putting it together --------------------------------------------------------------------------

function calculated(value: number, note: string, confidence = 0.7): Field<number> {
  return { value, raw: null, source: "calculated", confidence, note };
}

export function readBill(tokens: Token[], now: Date = new Date()): BillReading {
  const lines = toLines(tokens);
  const s = specs(now);
  const billMonth = pick(lines, s.billMonth);
  // The line under the bill-month label is a row of dates, not a history row.
  const skip = new Set<number>();
  for (const [label] of s.billMonth.labels) for (const h of findLabel(lines, label)) [h.line, h.line + 1].forEach((l) => skip.add(l));

  const peakRow = readTouRow(lines, "peak");
  const offRow = readTouRow(lines, "offpeak");
  const peakUnits = touField(peakRow, pick(lines, { labels: [["PEAK UNITS", 1]], parse: parseInteger, valid: between(0, 100_000), notAfter: ["OFF"] }));
  let offpeakUnits = touField(offRow, pick(lines, { labels: [["OFF PEAK UNITS", 1], ["OFFPEAK UNITS", 1]], parse: parseInteger, valid: between(0, 100_000) }));
  const tou = peakRow !== null || offRow !== null;

  let previousReading = tou ? missing<number>("This bill has separate peak and off-peak readings.") : pick(lines, s.previousReading);
  let presentReading = tou ? missing<number>("This bill has separate peak and off-peak readings.") : pick(lines, s.presentReading);
  let multiplier = pick(lines, s.multiplier);
  const fromReadings =
    previousReading.value != null && presentReading.value != null && presentReading.value >= previousReading.value ? (presentReading.value - previousReading.value) * (multiplier.value ?? 1) : null;
  const agrees = (u: number) => fromReadings != null && Math.abs(u - fromReadings) <= Math.max(1, u * 0.01);
  // On a time-of-use bill the column headed just "UNITS" holds the peak row, not the total.
  let units = pick(lines, tou ? { ...s.units, labels: s.units.labels.filter(([label]) => label !== "UNITS") } : s.units, agrees);
  if (units.value != null && agrees(units.value)) {
    // Readings and units read separately agree: each confirms the others.
    const sure = <T,>(f: Field<T>): Field<T> => (f.value == null ? f : { ...f, confidence: Math.max(f.confidence, 0.95) });
    previousReading = sure(previousReading);
    presentReading = sure(presentReading);
    if (multiplier.value != null) multiplier = sure(multiplier);
  }

  if (units.value == null && previousReading.value != null && presentReading.value != null && presentReading.value >= previousReading.value) {
    units = calculated((presentReading.value - previousReading.value) * (multiplier.value ?? 1), multiplier.value == null ? "Worked out from the meter readings (multiplying factor taken as 1)." : "Worked out from the meter readings.");
  }
  if (units.value == null && peakUnits.value != null && offpeakUnits.value != null) {
    units = calculated(peakUnits.value + offpeakUnits.value, "Peak plus off-peak units.");
  }
  if (offpeakUnits.value == null && units.value != null && peakUnits.value != null && units.value >= peakUnits.value) {
    offpeakUnits = calculated(units.value - peakUnits.value, "Units minus peak units.");
  }

  const history = readHistory(lines, skip);
  let monthlyAverage = pick(lines, s.monthlyAverage);
  if (monthlyAverage.value == null && history.length >= 3) {
    monthlyAverage = calculated(Math.round(history.reduce((sum, r) => sum + r.units, 0) / history.length), `Average of the ${history.length} months in the bill's history.`, 0.9);
  }

  const variableCharges = pick(lines, s.variableCharges);
  const unitRate =
    variableCharges.value != null && units.value != null && units.value > 0
      ? calculated(Math.round((variableCharges.value / units.value) * 100) / 100, "Variable charges divided by units: an average, as slabs and peak hours price units differently.", 0.9)
      : missing<number>();

  return {
    disco: readDisco(lines),
    reference: pick(lines, s.reference),
    consumerId: pick(lines, s.consumerId),
    tariff: pick(lines, s.tariff),
    sanctionedLoad: pick(lines, s.sanctionedLoad),
    billMonth,
    units,
    peakUnits,
    offpeakUnits,
    exportUnits: pick(lines, s.exportUnits),
    previousReading,
    presentReading,
    multiplier,
    mdi: pick(lines, s.mdi),
    monthlyAverage,
    variableCharges,
    fixedCharges: pick(lines, s.fixedCharges),
    unitRate,
    payable: pick(lines, s.payable),
    dueDate: pick(lines, s.dueDate),
    consumerClass: missing(),
    tariffCategory: missing(),
    readingDate: missing(),
    issueDate: missing(),
    payableAfter: missing(),
    billStatus: missing(),
    charges: readCharges(lines),
    history,
  };
}

/**
 * A bill from the words on it. When the page was recognised as the online bill, its boxes were
 * read one by one (`zones`) and are used instead of looking for labels across the page.
 */
export function readBillText(tokens: Token[], zones: Record<ZoneKey, Token[]> | null | undefined, now: Date = new Date()): BillReading {
  if (zones) return readOnlineBill(zones, readDisco(toLines(tokens)));
  return readBill(tokens, now);
}

/** How much of a bill was read: used to tell a scanned page from one with real text. */
export function textAmount(tokens: Token[]): number {
  return tokens.reduce((n, t) => n + compact(t.text).length, 0);
}
