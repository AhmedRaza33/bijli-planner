// Reading a page by its layout: words grouped into lines, labels found even when the text
// recogniser misread a letter, and the value either beside a label or under it (bills from
// different companies do both).

import { compact, levenshtein } from "./text";
import type { Token } from "./types";

export interface Line {
  page: number;
  cy: number;
  h: number;
  tokens: Token[];
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelHit {
  line: number;
  start: number;
  end: number;
  box: Box;
  distance: number;
}

/** Group words into lines: same page, vertical centres within half a line of each other. */
export function toLines(tokens: Token[]): Line[] {
  const sorted = tokens.filter((t) => t.text.trim()).sort((a, b) => a.page - b.page || a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const lines: Line[] = [];
  for (const t of sorted) {
    const cy = t.y + t.h / 2;
    const last = lines[lines.length - 1];
    if (last && last.page === t.page && Math.abs(cy - last.cy) <= Math.max(t.h, last.h) * 0.5) {
      last.tokens.push(t);
      last.cy = (last.cy * (last.tokens.length - 1) + cy) / last.tokens.length;
      last.h = Math.max(last.h, t.h);
    } else {
      lines.push({ page: t.page, cy, h: t.h, tokens: [t] });
    }
  }
  for (const line of lines) line.tokens.sort((a, b) => a.x - b.x);
  return lines;
}

export function boxOf(tokens: Token[]): Box {
  return {
    x0: Math.min(...tokens.map((t) => t.x)),
    y0: Math.min(...tokens.map((t) => t.y)),
    x1: Math.max(...tokens.map((t) => t.x + t.w)),
    y1: Math.max(...tokens.map((t) => t.y + t.h)),
  };
}

/** How many misread letters a label of this length may have and still count. */
function allowance(length: number): number {
  if (length <= 5) return 0;
  if (length <= 10) return 1;
  if (length <= 16) return 2;
  return 3;
}

/** Every place a label appears, as whole words, allowing a few misread letters in long labels. */
export function findLabel(lines: Line[], label: string, maxDistance?: number): LabelHit[] {
  const target = compact(label);
  const max = maxDistance ?? allowance(target.length);
  const hits: LabelHit[] = [];
  lines.forEach((line, li) => {
    const { tokens } = line;
    for (let i = 0; i < tokens.length; i++) {
      if (!compact(tokens[i].text)) continue;
      let acc = "";
      let best: LabelHit | null = null;
      for (let j = i; j < Math.min(tokens.length, i + 6); j++) {
        acc += compact(tokens[j].text);
        if (acc.length > target.length + max) break;
        const d = levenshtein(acc, target, max);
        if (d <= max && (!best || d < best.distance)) best = { line: li, start: i, end: j, box: boxOf(tokens.slice(i, j + 1)), distance: d };
      }
      if (best) {
        hits.push(best);
        i = best.end;
      }
    }
  });
  return hits;
}

/** Words after a label on its own line, up to the first wide gap after the value starts. */
export function inlineTokens(lines: Line[], hit: LabelHit): Token[] {
  const line = lines[hit.line];
  const after = line.tokens.slice(hit.end + 1).filter((t) => !/^[:=\-–]$/.test(t.text));
  const out: Token[] = [];
  for (const t of after) {
    if (out.length) {
      const prev = out[out.length - 1];
      if (t.x - (prev.x + prev.w) > Math.max(prev.h, t.h) * 1.6) break;
    }
    out.push(t);
    if (out.length >= 6) break;
  }
  return out;
}

/** Words under a label, in the line or two below it, in the label's column. */
export function belowTokens(lines: Line[], hit: LabelHit, maxLines = 2): { line: number; tokens: Token[] }[] {
  const line = lines[hit.line];
  const width = hit.box.x1 - hit.box.x0;
  const centre = (hit.box.x0 + hit.box.x1) / 2;
  const tol = Math.max(line.h * 2, width * 0.35);
  const out: { line: number; tokens: Token[] }[] = [];
  for (let li = hit.line + 1; li < lines.length && out.length < maxLines; li++) {
    const below = lines[li];
    if (below.page !== line.page) break;
    if (below.cy - line.cy > line.h * 4.5 * (out.length + 1)) break;
    const inColumn = below.tokens.filter((t) => t.x + t.w >= hit.box.x0 - tol && t.x <= hit.box.x1 + tol);
    if (!inColumn.length) continue;
    // Start from the word nearest the label's centre, then take its neighbours while they sit close.
    const nearest = inColumn.reduce((a, b) => (Math.abs(a.x + a.w / 2 - centre) <= Math.abs(b.x + b.w / 2 - centre) ? a : b));
    const all = below.tokens;
    let s = all.indexOf(nearest);
    let e = s;
    const close = (a: Token, b: Token) => b.x - (a.x + a.w) <= Math.max(a.h, b.h) * 0.9;
    while (s > 0 && e - s < 7 && close(all[s - 1], all[s])) s--;
    while (e < all.length - 1 && e - s < 7 && close(all[e], all[e + 1])) e++;
    out.push({ line: li, tokens: all.slice(s, e + 1) });
  }
  return out;
}

export function lineText(line: Line): string {
  return line.tokens.map((t) => t.text).join(" ");
}
