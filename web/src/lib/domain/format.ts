// Formatting shared by every screen. Ported unchanged from the first website (web/src/lib.ts);
// format.test.ts checks every function against what the old code returned.

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const SUMMER_MONTHS = new Set([4, 5, 6, 7, 8, 9, 10]);

/** Rupees: "Rs 1,234", "−Rs 50", "–" when there is no number. */
export function rs(x: number | null | undefined, digits = 0): string {
  if (x == null || !Number.isFinite(x)) return "–";
  const text = Math.abs(x).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
  return `${x < 0 ? "−" : ""}Rs ${text}`;
}

/** A number with up to `digits` decimals and no trailing zeros. */
export function num(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return "–";
  return x.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** A number with exactly `digits` decimals. */
export function fixed(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return "–";
  return x.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function hourLabel(h: number): string {
  const whole = Math.floor(h);
  const minutes = Math.round((h - whole) * 60);
  return `${String(whole % 24).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function monthYear(year: number, month: number): string {
  return `${MONTHS[month - 1]} ${year}`;
}

/** Today's date in this browser's time zone, as YYYY-MM-DD. */
export function todayKey(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export const CLASS_LABEL: Record<string, string> = {
  tou: "time of use",
  lifeline: "lifeline",
  protected: "protected",
  unprotected: "unprotected",
  prepaid: "prepaid",
};

export function cap(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** "item" / "items" */
export function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}
