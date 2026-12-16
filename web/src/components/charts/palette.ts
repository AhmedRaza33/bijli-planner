"use client";

import { useApp } from "@/lib/state/app-state";

// Categorical series in a fixed order, validated for colour-vision deficiency and contrast against
// both chart surfaces (the dataviz palette check). Recharts draws with SVG attributes, which can't
// read CSS variables, so the colours are picked here by theme.
export const SERIES = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};

const CHROME = {
  light: { surface: "#ffffff", ink: "#15171a", ink2: "#50555c", grid: "#ece9e2", axis: "#cbc6bb", band: "rgba(21,23,26,0.055)", bandStrong: "rgba(21,23,26,0.13)" },
  dark: { surface: "#171a1e", ink: "#eceae4", ink2: "#a9adb3", grid: "#2b2f35", axis: "#454a51", band: "rgba(255,255,255,0.06)", bandStrong: "rgba(255,255,255,0.14)" },
};

export type Palette = { series: string[] } & (typeof CHROME)["light"];

export function usePalette(): Palette {
  const { mode } = useApp();
  return { series: SERIES[mode], ...CHROME[mode] };
}

/** Colour slots by entity, so a series keeps its colour whichever others are shown. */
export const SLOT = { plan: 0, usual: 1, fixed: 0, flexible: 1, thermal: 2, solar: 3 } as const;
export const BENCH_SLOT: Record<string, number> = { greedy: 0, dp: 1, lp: 2, simplex: 3, milp: 4, bnb: 5, brute_force: 6, fast: 0, baseline: 1 };
