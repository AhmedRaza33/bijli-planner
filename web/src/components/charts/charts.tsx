"use client";

// The plan's charts, as on the first website: fixed colour per entity, one y-axis per chart, 2px
// lines, bars no wider than 24px with 4px rounded ends and 2px gaps, a legend for two or more
// series, a tooltip per mark or crosshair, and a table view for every chart.

import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BenchExperiment, PlanResponse } from "@/lib/api/types";
import { fixed, num } from "@/lib/domain/format";
import { compact, niceScale, powers, runs, tickInterval, values } from "@/lib/domain/scales";
import { ChartFrame, makeTip, type LegendItem, type SeriesSpec } from "./frame";
import { BENCH_SLOT, SLOT, usePalette } from "./palette";

const TICK = { fontSize: 11 };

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

// --- the day ---------------------------------------------------------------------------------------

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
    <>
      Rs {fixed(row.price as number, 2)}/unit{row.peak ? " · peak" : ""}
      {row.grid_on ? "" : " · no grid"}
    </>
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
      height={300}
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
          <XAxis dataKey="time" interval={tickInterval(plan.meta.slot_minutes)} tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={{ stroke: pal.axis }} />
          <YAxis tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={false} width={40} domain={y.domain} ticks={y.ticks} tickFormatter={(v: number) => num(v, 2)} />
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
          {hasSolar && <Line dataKey="solar" type="monotone" stroke={solar.color} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: pal.surface, strokeWidth: 2 }} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

// --- line comparisons ------------------------------------------------------------------------------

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
          <XAxis dataKey="time" interval={tickInterval(slotMinutes)} tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={{ stroke: pal.axis }} />
          <YAxis tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={false} width={44} domain={y.domain} ticks={y.ticks} tickFormatter={(v: number) => num(v, 2)} />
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

// --- grouped bars (what-if months) -----------------------------------------------------------------

export function PairBars({
  title,
  subtitle,
  rows,
  series,
  unit,
  xKey,
  height = 280,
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
          <XAxis dataKey={xKey} tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={{ stroke: pal.axis }} />
          <YAxis tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={false} width={56} domain={y.domain} ticks={y.ticks} tickFormatter={(v: number) => format(v)} />
          <Tooltip content={makeTip(series, unit, 0)} cursor={{ fill: pal.band, stroke: "none" }} isAnimationActive={false} />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} fill={s.color} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

// --- benchmarks ------------------------------------------------------------------------------------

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
    logX && s.slope != null ? <>slope {fixed(Math.abs(s.slope) < 0.005 ? 0 : s.slope, 2)}</> : s.growth != null ? <>×{fixed(s.growth, 2)} per step</> : null;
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
        <p className="text-[0.8125rem] leading-5 text-ink-3">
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
            tick={{ ...TICK, fill: pal.ink2 }}
            tickLine={false}
            axisLine={{ stroke: pal.axis }}
            tickFormatter={(v: number) => num(v, 0)}
          />
          <YAxis scale="log" domain={[yTicks[0], yTicks[yTicks.length - 1]]} ticks={yTicks} allowDataOverflow tick={{ ...TICK, fill: pal.ink2 }} tickLine={false} axisLine={false} width={48} tickFormatter={compact} />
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
