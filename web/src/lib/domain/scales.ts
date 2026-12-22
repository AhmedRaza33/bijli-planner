// Axis maths for the charts. Ported unchanged from the first website (components/charts.tsx);
// scales.test.ts checks it against what the old code returned.

import { num } from "./format";

export function niceStep(range: number, count: number): number {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
}

/** Round axis limits and evenly spaced ticks (steps of 1, 2, 2.5 or 5 times a power of ten). */
export function niceScale(lo: number, hi: number, count = 4): { domain: [number, number]; ticks: number[] } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { domain: [0, 1], ticks: [0, 0.5, 1] };
  if (hi - lo < 1e-9) hi = lo + (Math.abs(lo) > 1 ? Math.abs(lo) * 0.1 : 1);
  const step = niceStep(hi - lo, count);
  const start = Math.floor(lo / step + 1e-9) * step;
  const end = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step * 1e-6; v += step) ticks.push(Number(v.toFixed(10)));
  return { domain: [start, end], ticks };
}

/** Runs of consecutive true values, as [first, last] index pairs. */
export function runs(flags: boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  flags.forEach((on, i) => {
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push([start, i - 1]);
      start = -1;
    }
  });
  if (start >= 0) out.push([start, flags.length - 1]);
  return out;
}

/** Show an x tick every three hours, whatever the slot length. */
export function tickInterval(slotMinutes: number): number {
  return Math.max(0, Math.round(180 / slotMinutes) - 1);
}

export function powers(min: number, max: number): number[] {
  const out: number[] = [];
  for (let p = Math.floor(Math.log10(min)); p <= Math.ceil(Math.log10(max)); p++) out.push(10 ** p);
  return out;
}

export function values(rows: Record<string, unknown>[], keys: string[]): number[] {
  return rows.flatMap((r) => keys.map((k) => r[k])).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

/** Short axis labels for log scales: 1.5k, 2.5M. */
export function compact(v: number): string {
  if (v >= 1e6) return `${num(v / 1e6, 1)}M`;
  if (v >= 1e3) return `${num(v / 1e3, 1)}k`;
  return v >= 1 ? num(v, 0) : String(v);
}
