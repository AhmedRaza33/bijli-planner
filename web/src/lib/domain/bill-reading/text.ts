// Small text tools for reading bills: edit distance, OCR clean-up, and parsers for the kinds of
// value a bill prints (numbers, rupees, months, dates, reference numbers, tariff codes).

import type { Token } from "./types";

export const MONTH_WORDS: Record<string, number> = {
  JAN: 1,
  JANUARY: 1,
  FEB: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCH: 3,
  APR: 4,
  APRIL: 4,
  MAY: 5,
  JUN: 6,
  JUNE: 6,
  JUL: 7,
  JULY: 7,
  AUG: 8,
  AUGUST: 8,
  SEP: 9,
  SEPT: 9,
  SEPTEMBER: 9,
  OCT: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBER: 11,
  DEC: 12,
  DECEMBER: 12,
};

/** Edit distance between two strings, giving up (returning max + 1) once it can't be within `max`. */
export function levenshtein(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Letters and digits only, upper case: "Ref. No:" → "REFNO". */
export function compact(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Read OCR'd letters as the digits they usually are, but only in tokens that are mostly digits already. */
export function fixDigits(text: string): { text: string; fixed: boolean } {
  const core = text.replace(/[,.\s-]/g, "");
  if (!core) return { text, fixed: false };
  const digits = core.replace(/[^0-9]/g, "").length;
  if (digits === core.length || digits / core.length < 0.6) return { text, fixed: false };
  const map: Record<string, string> = { O: "0", o: "0", Q: "0", D: "0", l: "1", I: "1", i: "1", "|": "1", S: "5", s: "5", B: "8", Z: "2", z: "2" };
  let fixed = false;
  const out = text.replace(/[OoQDlIi|SsBZz]/g, (c) => {
    fixed = true;
    return map[c] ?? c;
  });
  return { text: out, fixed };
}

/** Read OCR'd digits in a word as the letters they usually are ("LESC0" → "LESCO"). */
export function fixLetters(text: string): string {
  return text.replace(/0/g, "O").replace(/1/g, "I").replace(/5/g, "S").replace(/8/g, "B");
}

export interface Parsed<T> {
  value: T;
  used: number;
  fixed: boolean;
  raw: string;
}

function rawOf(tokens: Token[], used: number): string {
  return tokens
    .slice(0, used)
    .map((t) => t.text)
    .join(" ");
}

const NUMBER = /^[-−]?\d{1,3}(,\d{2,3})*(\.\d+)?$|^[-−]?\d+(\.\d+)?$/;

/** A plain number: "300", "1,234", "5.000". */
export function parseNumberText(text: string): { value: number; fixed: boolean } | null {
  const cleaned = text.replace(/^[:=]+|[:=]+$/g, "");
  const { text: t, fixed } = fixDigits(cleaned);
  if (!NUMBER.test(t)) return null;
  const value = Number(t.replace(/,/g, "").replace("−", "-"));
  return Number.isFinite(value) ? { value, fixed } : null;
}

export function parseNumber(tokens: Token[]): Parsed<number> | null {
  if (!tokens.length) return null;
  const n = parseNumberText(tokens[0].text);
  return n ? { value: n.value, used: 1, fixed: n.fixed, raw: tokens[0].text } : null;
}

export function parseInteger(tokens: Token[]): Parsed<number> | null {
  const n = parseNumber(tokens);
  return n && Number.isInteger(n.value) ? n : null;
}

/** A load in kW: "5", "5.000 KW", "5KW", "5 kW". */
export function parseKw(tokens: Token[]): Parsed<number> | null {
  if (!tokens.length) return null;
  const first = tokens[0].text.replace(/kw$/i, "");
  const n = parseNumberText(first);
  if (!n) return null;
  const unitNext = tokens[1] && /^kw\.?$/i.test(tokens[1].text);
  const used = unitNext ? 2 : 1;
  return { value: n.value, used, fixed: n.fixed, raw: rawOf(tokens, used) };
}

/** Rupees: "9,089", "Rs. 9,089.66", "PKR 120", "1,050-" or "(120)" for a credit. */
export function parseMoney(tokens: Token[]): Parsed<number> | null {
  let i = 0;
  if (tokens[i] && /^(rs\.?|pkr|rs\.?:)$/i.test(tokens[i].text)) i++;
  const tok = tokens[i];
  if (!tok) return null;
  let text = tok.text.replace(/^rs\.?/i, "");
  let sign = 1;
  if (/^\(.*\)$/.test(text)) {
    sign = -1;
    text = text.slice(1, -1);
  }
  if (/[-−]$/.test(text)) {
    sign = -1;
    text = text.slice(0, -1);
  }
  const n = parseNumberText(text);
  if (!n) return null;
  let used = i + 1;
  if (tokens[used] && /^(cr|cr\.)$/i.test(tokens[used].text)) {
    sign = -1;
    used++;
  }
  return { value: sign * n.value, used, fixed: n.fixed, raw: rawOf(tokens, used) };
}

function twoDigitYear(y: number): number {
  return y < 100 ? 2000 + y : y;
}

/** A billing month: "JUL 25", "JUL-25", "JUL25", "July 2025", "Jul-2025", "07/2025", "2025-07". */
export function parseMonthYear(tokens: Token[]): Parsed<{ year: number; month: number }> | null {
  if (!tokens.length) return null;
  const one = tokens[0].text.toUpperCase().replace(/[.,]$/, "");
  let m = /^([A-Z]{3,9})[-/ ']?(\d{2}|\d{4})$/.exec(fixLettersInMonth(one));
  if (m && MONTH_WORDS[m[1]]) return { value: { year: twoDigitYear(Number(m[2])), month: MONTH_WORDS[m[1]] }, used: 1, fixed: false, raw: tokens[0].text };
  m = /^(\d{1,2})[-/](\d{4}|\d{2})$/.exec(one);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { value: { year: twoDigitYear(Number(m[2])), month: Number(m[1]) }, used: 1, fixed: false, raw: tokens[0].text };
  m = /^(\d{4})[-/](\d{1,2})$/.exec(one);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { value: { year: Number(m[1]), month: Number(m[2]) }, used: 1, fixed: false, raw: tokens[0].text };
  const word = fixLettersInMonth(one.replace(/[-,]$/, ""));
  if (MONTH_WORDS[word] && tokens[1]) {
    const y = /^[-']?(\d{2}|\d{4})[.,]?$/.exec(tokens[1].text);
    if (y) return { value: { year: twoDigitYear(Number(y[1])), month: MONTH_WORDS[word] }, used: 2, fixed: false, raw: rawOf(tokens, 2) };
  }
  return null;
}

/** OCR often reads the O in OCT/NOV as a zero. */
function fixLettersInMonth(text: string): string {
  const m = /^([A-Z0-9]{3,9}?)([-/ ']?\d{2,4})?$/.exec(text);
  if (!m) return text;
  return fixLetters(m[1]) + (m[2] ?? "");
}

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A date: "07 AUG 25", "07-AUG-2025", "07/08/2025" (day first), "2025-08-07", "AUG 07, 2025". */
export function parseDate(tokens: Token[]): Parsed<string> | null {
  if (!tokens.length) return null;
  const one = tokens[0].text.toUpperCase().replace(/[.,]$/, "");
  let m = /^(\d{1,2})[-/ ]([A-Z0-9]{3,9})[-/ ](\d{2}|\d{4})$/.exec(one);
  if (m && MONTH_WORDS[fixLetters(m[2])]) {
    const d = isoDate(twoDigitYear(Number(m[3])), MONTH_WORDS[fixLetters(m[2])], Number(m[1]));
    if (d) return { value: d, used: 1, fixed: false, raw: tokens[0].text };
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(one);
  if (m) {
    const d = isoDate(twoDigitYear(Number(m[3])), Number(m[2]), Number(m[1]));
    if (d) return { value: d, used: 1, fixed: false, raw: tokens[0].text };
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(one);
  if (m) {
    const d = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (d) return { value: d, used: 1, fixed: false, raw: tokens[0].text };
  }
  // three tokens: 07 AUG 25 / AUG 07 2025
  if (tokens.length >= 3) {
    const [a, b, c] = tokens.slice(0, 3).map((t) => t.text.toUpperCase().replace(/[.,]$/, ""));
    const year = /^(\d{2}|\d{4})$/.test(c) ? twoDigitYear(Number(c)) : null;
    if (year) {
      if (/^\d{1,2}$/.test(a) && MONTH_WORDS[fixLetters(b)]) {
        const d = isoDate(year, MONTH_WORDS[fixLetters(b)], Number(a));
        if (d) return { value: d, used: 3, fixed: false, raw: rawOf(tokens, 3) };
      }
      if (MONTH_WORDS[fixLetters(a)] && /^\d{1,2}$/.test(b)) {
        const d = isoDate(year, MONTH_WORDS[fixLetters(a)], Number(b));
        if (d) return { value: d, used: 3, fixed: false, raw: rawOf(tokens, 3) };
      }
    }
  }
  return null;
}

/** A reference or account number: groups of digits, 10 to 16 in all, perhaps ending in a letter ("12 11111 1111111 U"). */
export function parseReference(tokens: Token[]): Parsed<string> | null {
  let digits = "";
  let used = 0;
  let fixed = false;
  const parts: string[] = [];
  for (const t of tokens.slice(0, 5)) {
    const f = fixDigits(t.text);
    if (/^\d+$/.test(f.text.replace(/-/g, ""))) {
      digits += f.text.replace(/-/g, "");
      parts.push(f.text);
      fixed ||= f.fixed;
      used++;
      continue;
    }
    if (/^[A-Z]$/i.test(t.text) && digits.length >= 10) {
      parts.push(t.text.toUpperCase());
      used++;
    }
    break;
  }
  if (digits.length < 10 || digits.length > 16) return null;
  return { value: parts.join(" "), used, fixed, raw: rawOf(tokens, used) };
}

/** A consumer or customer id: 5 to 12 digits. */
export function parseConsumerId(tokens: Token[]): Parsed<string> | null {
  if (!tokens.length) return null;
  const f = fixDigits(tokens[0].text);
  return /^\d{5,12}$/.test(f.text) ? { value: f.text, used: 1, fixed: f.fixed, raw: tokens[0].text } : null;
}

/** A tariff code: "A-1(01)", "A-1a(01)T", "A1-R", "A1". */
export function parseTariff(tokens: Token[]): Parsed<string> | null {
  if (!tokens.length) return null;
  const t = tokens[0].text.toUpperCase().replace(/[.,]$/, "");
  return /^[A-E]-?\d[A-Z]?(\(\d{1,2}\))?[A-Z]?(-[A-Z]{1,3})?$/.test(t) ? { value: tokens[0].text.replace(/[.,]$/, ""), used: 1, fixed: false, raw: tokens[0].text } : null;
}
