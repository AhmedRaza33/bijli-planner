// Charts follow the dataviz method: fixed categorical order per entity, one y-axis per chart,
// 2px lines, <=24px bars with 4px rounded data-ends and 2px surface gaps, a legend for two or
// more series, a crosshair or per-mark tooltip, and a table view for every chart.

import { useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fixed, num } from "../lib";
import { useApp } from "../state";
import type { BenchExperiment, PlanResponse } from "../types";

export const SERIES = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};

const CHROME = {
  light: { surface: "#ffffff", ink: "#191919", ink2: "#666666", grid: "#e7e7e7", axis: "#c2c2c2", band: "rgba(25,25,25,0.055)", bandStrong: "rgba(25,25,25,0.13)" },
  dark: { surface: "#191919", ink: "#efefef", ink2: "#9c9c9c", grid: "#303030", axis: "#474747", band: "rgba(255,255,255,0.06)", bandStrong: "rgba(255,255,255,0.14)" },
};

export function usePalette() {
  const { mode } = useApp();
  return { series: SERIES[mode], ...CHROME[mode] };
}

/** Colour slots by entity, so a series keeps its colour whichever others are shown. */
export const SLOT = { plan: 0, usual: 1, fixed: 0, flexible: 1, thermal: 2, solar: 3 } as const;
const BENCH_SLOT: Record<string, number> = { greedy: 0, dp: 1, lp: 2, simplex: 3, milp: 4, bnb: 5, brute_force: 6, fast: 0, baseline: 1 };

// --- legend, table, frame ----------------------------------------------------------------------

export interface LegendItem {
  label: string;
  color: string;
  kind?: "bar" | "line" | "dash" | "band";
}

function Swatch({ color, kind = "bar" }: { color: string; kind?: LegendItem["kind"] }) {
  if (kind === "bar") {
    return (
      <svg width="12" height="12" aria-hidden>
        <rect width="12" height="12" rx="3" fill={color} />
      </svg>
    );
  }
  if (kind === "band") {
    return (
      <svg width="16" height="12" aria-hidden>
        <rect width="16" height="12" rx="2" fill={color} />
      </svg>
    );
  }
  return (
    <svg width="20" height="12" aria-hidden>
      <line x1="2" y1="6" x2="18" y2="6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={kind === "dash" ? "4 3" : undefined} />
    </svg>
  );
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <div className="legend">
      {items.map((item) => (
        <span key={item.label}>
          <Swatch color={item.color} kind={item.kind} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

export interface Column {
  key: string;
  label: string;
  num?: boolean;
  format?: (value: unknown, row: Record<string, unknown>) => ReactNode;
}

export function DataTable({ columns, rows, maxHeight = 360 }: { columns: Column[]; rows: Record<string, unknown>[]; maxHeight?: number }) {
  return (
    <div className="table-wrap" style={{ maxHeight }}>
      <table className="table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.num ? "num" : undefined} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className={row._total ? "total" : undefined}>
              {columns.map((c) => {
                const value = row[c.key];
                return (
                  <td key={c.key} className={c.num ? "num" : undefined}>
                    {c.format ? c.format(value, row) : typeof value === "number" ? num(value, 3) : value == null ? "–" : String(value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartFrame({
  title,
  subtitle,
  legend,
  table,
  height = 260,
  children,
  footer,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  legend?: LegendItem[];
  table?: { columns: Column[]; rows: Record<string, unknown>[] };
  height?: number;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="card chart-frame">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {table && (
          <button className="btn small ghost no-print" aria-pressed={showTable} onClick={() => setShowTable((v) => !v)}>
            {showTable ? "Show chart" : "Show table"}
          </button>
        )}
      </div>
      {!showTable && legend && legend.length > 1 && <Legend items={legend} />}
      {showTable && table ? (
        <DataTable columns={table.columns} rows={table.rows} />
      ) : (
        <div className="chart-box" style={{ height }}>
          {children}
        </div>
      )}
      {footer}
    </section>
  );
}

// --- tooltip -----------------------------------------------------------------------------------

export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
}

function TipLine({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <svg width="14" height="8" aria-hidden>
      <line x1="1" y1="4" x2="13" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? "3 2" : undefined} />
    </svg>
  );
}

function makeTip(series: SeriesSpec[], unit: string, digits: number, extra?: (row: Record<string, unknown>) => ReactNode, titleOf?: (label: unknown) => ReactNode) {
  return function Tip(props: { active?: boolean; label?: unknown; payload?: readonly { payload?: Record<string, unknown> }[] }) {
    if (!props.active || !props.payload?.length) return null;
    const row = props.payload[0].payload ?? {};
    return (
      <div className="tip">
        <div className="tip-title">{titleOf ? titleOf(props.label) : String(props.label ?? "")}</div>
        {series
          .filter((s) => row[s.key] != null)
          .map((s) => (
            <div className="tip-row" key={s.key}>
              <TipLine color={s.color} dashed={s.dashed} />
              <strong>{unit === "Rs" ? `Rs ${fixed(row[s.key] as number, digits)}` : `${fixed(row[s.key] as number, digits)} ${unit}`}</strong>
              <span>{s.label}</span>
            </div>
          ))}
        {extra?.(row)}
      </div>
    );
  };
}

function runs(flags: boolean[]): [number, number][] {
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

/** A stacked segment: 2px surface gap below it, 4px rounded top only when it is the top of its stack. */
function Segment(props: { x?: number; y?: number; width?: number; height?: number; fill?: string; payload?: Record<string, number>; order: string[]; index: number }) {
  const { x = 0, y = 0, width = 0, height = 0, fill, payload = {}, order, index } = props;
  if (!(height > 0.5) || !(width > 0)) return null;
  const below = order.slice(0, index).some((k) => (payload[k] ?? 0) > 1e-4);
  const above = order.slice(index + 1).some((k) => (payload[k] ?? 0) > 1e-4);
  const h = height - (below ? 2 : 0);
  if (h <= 0) return null;
  const r = above ? 0 : Math.min(4, width / 2, h);
  const d =
    r > 0
      ? `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + h}Z`
      : `M${x},${y}h${width}v${h}h${-width}Z`;
  return <path d={d} fill={fill} />;
}

function niceStep(range: number, count: number): number {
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

function values(rows: Record<string, unknown>[], keys: string[]): number[] {
  return rows.flatMap((r) => keys.map((k) => r[k])).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

function tickInterval(slotMinutes: number): number {
  return Math.max(0, Math.round(180 / slotMinutes) - 1);
}

// --- the day -----------------------------------------------------------------------------------

export function DayChart({ plan }: { plan: PlanResponse }) {
  const pal = usePalette();
  const rows = plan.slots.map((s) => ({
    time: s.time,
    fixed: s.fixed_kw,
    flexible: s.flexible_kw,
    thermal: s.thermal_kw,
    solar: s.solar_kw,
    load: s.load_kw,
    price: s.price,
    peak: s.peak,
    grid_on: s.grid_on,
  }));
  const hasThermal = rows.some((r) => r.thermal > 1e-3);
  const hasSolar = rows.some((r) => r.solar > 1e-3);
  const parts: SeriesSpec[] = [
    { key: "fixed", label: "Runs at its usual time", color: pal.series[SLOT.fixed] },
    { key: "flexible", label: "Planned appliances", color: pal.series[SLOT.flexible] },
    ...(hasThermal ? [{ key: "thermal", label: "AC, planned cooling", color: pal.series[SLOT.thermal] }] : []),
  ];
  const solar: SeriesSpec = { key: "solar", label: "Solar", color: pal.series[SLOT.solar] };
  const order = parts.map((p) => p.key);
  const peakRuns = runs(plan.slots.map((s) => s.peak));
  const outageRuns = runs(plan.slots.map((s) => !s.grid_on));
  const tip = makeTip([...parts, ...(hasSolar ? [solar] : [])], "kW", 2, (row) => (
    <div className="tip-note">
      Rs {fixed(row.price as number, 2)}/unit{row.peak ? " · peak" : ""}
      {row.grid_on ? "" : " · no grid"}
    </div>
  ));
  const y = niceScale(0, Math.max(0.1, ...rows.map((r) => Math.max(r.fixed + r.flexible + r.thermal, r.solar))));
  const legend: LegendItem[] = [
    ...parts.map((p) => ({ label: p.label, color: p.color })),
    ...(hasSolar ? [{ label: "Solar", color: solar.color, kind: "line" as const }] : []),
    ...(peakRuns.length ? [{ label: "Peak hours", color: pal.band, kind: "band" as const }] : []),
    ...(outageRuns.length ? [{ label: "Load-shedding", color: pal.bandStrong, kind: "band" as const }] : []),
  ];
  return (
    <ChartFrame
      title="Your day, hour by hour"
      subtitle="What runs when in the plan, in kW, against the solar curve."
      legend={legend}
      height={280}
      table={{
        columns: [
          { key: "time", label: "Time" },
          { key: "fixed", label: "Usual-time kW", num: true },
          { key: "flexible", label: "Planned kW", num: true },
          ...(hasThermal ? [{ key: "thermal", label: "AC kW", num: true }] : []),
          ...(hasSolar ? [{ key: "solar", label: "Solar kW", num: true }] : []),
          { key: "price", label: "Rs/unit", num: true, format: (v: unknown) => fixed(v as number, 2) },
          { key: "peak", label: "Peak", format: (v: unknown) => (v ? "Yes" : "") },
          { key: "grid_on", label: "Grid", format: (v: unknown) => (v ? "On" : "Off") },
        ],
        rows,
      }}
    >
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 20, right: 8, bottom: 0, left: -8 }} barCategoryGap="18%">
          <CartesianGrid vertical={false} stroke={pal.grid} />
          {peakRuns.map(([a, b]) => (
            <ReferenceArea key={`peak${a}`} x1={rows[a].time} x2={rows[b].time} fill={pal.band} fillOpacity={1} label={{ value: "Peak", position: "insideTop", fill: pal.ink2, fontSize: 11 }} />
          ))}
          {outageRuns.map(([a, b]) => (
            <ReferenceArea key={`out${a}`} x1={rows[a].time} x2={rows[b].time} fill={pal.bandStrong} fillOpacity={1} label={{ value: "No grid", position: "insideTop", fill: pal.ink2, fontSize: 11 }} />
          ))}
          <XAxis dataKey="time" interval={tickInterval(plan.meta.slot_minutes)} tick={{ fill: pal.ink2, fontSize: 11 }} tickLine={false} axisLine={{ stroke: pal.axis }} />
          <YAxis tick={{ fill: pal.ink2, fontSize: 11 }} tickLine={false} axisLine={false} width={40} domain={y.domain} ticks={y.ticks} tickFormatter={(v: number) => num(v, 2)} />
          <Tooltip content={tip} cursor={{ fill: pal.band, stroke: "none" }} isAnimationActive={false} />
          {parts.map((p, i) => (
            <Bar
              key={p.key}
              dataKey={p.key}
              stackId="load"
              fill={p.color}
              maxBarSize={24}
              isAnimationActive={false}
              shape={(props: unknown) => <Segment {...(props as object)} order={order} index={i} />}
            />
          ))}
          {hasSolar && (
            <Line dataKey="solar" type="monotone" stroke={solar.color} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: pal.surface, strokeWidth: 2 }} isAnimationActive={false} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

// --- line comparisons --------------------------------------------------------------------------

export function LinesChart({
  title,
  subtitle,
  rows,
  series,
  unit,
  digits = 2,
  slotMinutes = 60,
  refLines = [],
  height = 220,
  step = false,
  fromZero = true,
  yMax,
  footer,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  rows: Record<string, unknown>[];
  series: SeriesSpec[];
  unit: string;
  digits?: number;
  slotMinutes?: number;
  refLines?: { y: number; label: string }[];
  height?: number;
  step?: boolean;
  fromZero?: boolean;
  yMax?: number;
  footer?: ReactNode;
}) {
  const pal = usePalette();
  const all = [...values(rows, series.map((s) => s.key)), ...refLines.map((r) => r.y), ...(yMax != null ? [yMax] : [])];
  const y = niceScale(fromZero ? Math.min(0, ...all) : Math.min(...all), Math.max(...all));
  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      height={height}
      footer={footer}
      legend={series.map((s) => ({ label: s.label, color: s.color, kind: s.dashed ? "dash" : "line" }))}
      table={{
        columns: [{ key: "time", label: "Time" }, ...series.map((s) => ({ key: s.key, label: `${s.label} (${unit})`, num: true, format: (v: unknown) => fixed(v as number, digits) }))],
        rows,
      }}
    >
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} stroke={pal.grid} />
          <XAxis dataKey="time" interval={tickInterval(slotMinutes)} tick={{ fill: pal.ink2, fontSize: 11 }} tickLine={false} axisLine={{ stroke: pal.axis }} />
          <YAxis
            tick={{ fill: pal.ink2, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={44}
            domain={y.domain}
            ticks={y.ticks}
            tickFormatter={(v: number) => num(v, 2)}
          />
          <Tooltip content={makeTip(series, unit, digits)} cursor={{ stroke: pal.ink2, strokeWidth: 1 }} isAnimationActive={false} />
          {refLines.map((r) => (
            <ReferenceLine key={r.label} y={r.y} stroke={pal.ink2} strokeDasharray="2 3" label={{ value: r.label, position: "insideBottomRight", fill: pal.ink2, fontSize: 11 }} />
          ))}
          {series.map((s) => (
            <Line
              key={s.key}
              dataKey={s.key}
              type={step ? "stepAfter" : "monotone"}
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.dashed ? "5 4" : undefined}
              dot={false}
              activeDot={{ r: 4, stroke: pal.surface, strokeWidth: 2 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

// --- grouped bars (what-if months) -------------------------------------------------------------

export function PairBars({
  title,
  subtitle,
  rows,
  series,
  unit,
  xKey,
  height = 260,
  format,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  rows: Record<string, unknown>[];
  series: SeriesSpec[];
  unit: string;
  xKey: string;
  height?: number;
  format: (v: number) => string;
}) {
  const pal = usePalette();
  const y = niceScale(0, Math.max(1, ...values(rows, series.map((s) => s.key))));
  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      height={height}
      legend={series.map((s) => ({ label: s.label, color: s.color }))}
      table={{ columns: [{ key: xKey, label: "Month" }, ...series.map((s) => ({ key: s.key, label: s.label, num: true, format: (v: unknown) => format(v as number) }))], rows }}
    >
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 4 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={pal.grid} />
          <XAxis dataKey={xKey} tick={{ fill: pal.ink2, fontSize: 11 }} tickLine={false} axisLine={{ stroke: pal.axis }} />
          <YAxis tick={{ fill: pal.ink2, fontSize: 11 }} tickLine={false} axisLine={false} width={56} domain={y.domain} ticks={y.ticks} tickFormatter={(v: number) => format(v)} />
          <Tooltip content={makeTip(series, unit, 0)} cursor={{ fill: pal.band, stroke: "none" }} isAnimationActive={false} />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} fill={s.color} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

// --- benchmarks --------------------------------------------------------------------------------

function powers(min: number, max: number): number[] {
  const out: number[] = [];
  for (let p = Math.floor(Math.log10(min)); p <= Math.ceil(Math.log10(max)); p++) out.push(10 ** p);
  return out;
}

function compact(v: number): string {
  if (v >= 1e6) return `${num(v / 1e6, 1)}M`;
  if (v >= 1e3) return `${num(v / 1e3, 1)}k`;
  return v >= 1 ? num(v, 0) : String(v);
}

export function BenchChart({ experiment }: { experiment: BenchExperiment }) {
  const pal = usePalette();
  const xs = [...new Set(experiment.series.flatMap((s) => s.x))].sort((a, b) => a - b);
  const rows = xs.map((x) => {
    const row: Record<string, unknown> = { x };
    for (const s of experiment.series) {
      const i = s.x.indexOf(x);
      row[s.key] = i >= 0 ? s.y[i] : null;
    }
    return row;
  });
  const series: SeriesSpec[] = experiment.series.map((s, i) => ({ key: s.key, label: s.name, color: pal.series[BENCH_SLOT[s.key] ?? i] }));
  const ys = experiment.series.flatMap((s) => s.y).filter((y) => y > 0);
  const yTicks = powers(Math.min(...ys), Math.max(...ys));
  const logX = experiment.log_x !== false;
  const ms = /\(ms\)/.test(experiment.y_label);
  const unit = ms ? "ms" : experiment.y_label.toLowerCase();
  const describe = (s: BenchExperiment["series"][number]) =>
    logX && s.slope != null ? (
      <>
        slope {fixed(Math.abs(s.slope) < 0.005 ? 0 : s.slope, 2)}
      </>
    ) : s.growth != null ? (
      <>×{fixed(s.growth, 2)} per step</>
    ) : null;
  return (
    <ChartFrame
      title={experiment.title}
      subtitle={experiment.note}
      height={250}
      legend={series.map((s) => ({ label: s.label, color: s.color, kind: "line" }))}
      table={{
        columns: [
          { key: "x", label: experiment.x_label, num: true },
          ...series.map((s) => ({ key: s.key, label: ms ? `${s.label} (ms)` : s.label, num: true, format: (v: unknown) => (v == null ? "–" : num(v as number, 3)) })),
        ],
        rows,
      }}
      footer={
        <p className="footnote">
          {experiment.series.map((s, i) => (
            <span key={s.key}>
              {i > 0 && " · "}
              {s.name}: {describe(s)}
            </span>
          ))}
          . {experiment.x_label} across, {experiment.y_label.toLowerCase()} up, {logX ? "both on log scales" : `${ms ? "time" : "count"} on a log scale`}.
        </p>
      }
    >
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={pal.grid} />
          <XAxis
            dataKey="x"
            type="number"
            scale={logX ? "log" : "linear"}
            domain={["dataMin", "dataMax"]}
            ticks={xs}
            tick={{ fill: pal.ink2, fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: pal.axis }}
            tickFormatter={(v: number) => num(v, 0)}
          />
          <YAxis
            scale="log"
            domain={[yTicks[0], yTicks[yTicks.length - 1]]}
            ticks={yTicks}
            allowDataOverflow
            tick={{ fill: pal.ink2, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={48}
            tickFormatter={compact}
          />
          <Tooltip content={makeTip(series, unit, ms ? 3 : 0, undefined, (x) => `${experiment.x_label}: ${num(x as number, 0)}`)} cursor={{ stroke: pal.ink2, strokeWidth: 1 }} isAnimationActive={false} />
          {series.map((s) => (
            <Line
              key={s.key}
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={2}
              dot={{ r: 4, fill: s.color, stroke: pal.surface, strokeWidth: 2 }}
              activeDot={{ r: 5, stroke: pal.surface, strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
