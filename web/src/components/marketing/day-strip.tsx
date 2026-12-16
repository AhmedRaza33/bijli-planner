"use client";

import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/field";
import { MONTHS, fixed, num, rs } from "@/lib/domain/format";
import sample from "@/content/homepage-sample.json";

// The homepage's worked example: one July day in a real sample home, as the planner computed it
// (api/homepage_sample.py). Bars are the home's load each hour, split into what came from the grid
// and what the panels covered; the pale hill is the solar available. Switching to the plan moves
// the evening jobs into the hill.
//
// The shapes are an SVG stretched to the box; every label is HTML on top, so text stays the same
// size on a phone and on a wide screen.

type View = "usual" | "plan";

const W = 720;
const H = 250;
const LEFT = 30;
const RIGHT = 4;
const TOP = 40;
const BASE = 220;
const COL = (W - LEFT - RIGHT) / 24;
const BAR = 16;
const Y_MAX = 3.5;
const K = (BASE - TOP) / Y_MAX;
const EASE = [0.22, 1, 0.36, 1] as const;

const pctX = (x: number) => `${(x / W) * 100}%`;
const pctY = (y: number) => `${(y / H) * 100}%`;
const colCentre = (i: number) => LEFT + i * COL + COL / 2;

function barPath(x: number, top: number, height: number, radius: number) {
  const h = Math.max(0, height);
  const r = Math.min(radius, BAR / 2, h);
  return `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + BAR - r}Q${x + BAR},${top} ${x + BAR},${top + r}V${top + h}Z`;
}

function geometry(view: View) {
  return sample.slots.map((s, i) => {
    const load = view === "usual" ? s.usual_load : s.plan_load;
    const grid = view === "usual" ? s.usual_grid : s.plan_grid;
    const own = Math.max(0, load - grid);
    const x = LEFT + i * COL + (COL - BAR) / 2;
    const ownH = own * K;
    const gap = ownH > 0.5 && grid * K > 0.5 ? 2 : 0;
    const gridH = Math.max(0, grid * K - gap);
    const ownTop = BASE - ownH;
    return {
      own: barPath(x, ownTop, ownH, gridH > 0.5 ? 0 : 3),
      grid: barPath(x, gridH > 0.5 ? ownTop - gap - gridH : BASE, gridH, 3),
      gridKw: grid,
      ownKw: own,
    };
  });
}

const VIEWS: Record<View, ReturnType<typeof geometry>> = { usual: geometry("usual"), plan: geometry("plan") };

function solarHill() {
  const lit = sample.slots
    .map((s, i) => ({
      x: colCentre(i),
      y: BASE - s.solar * K,
      on: s.solar > 0 || (sample.slots[i + 1]?.solar ?? 0) > 0 || (sample.slots[i - 1]?.solar ?? 0) > 0,
    }))
    .filter((p) => p.on);
  const line = lit.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
  const area = `M${lit[0].x.toFixed(1)},${BASE}${line.replace(/^M/, "L")}L${lit[lit.length - 1].x.toFixed(1)},${BASE}Z`;
  return { area, line };
}

const HILL = solarHill();
const PEAK_START = sample.slots.findIndex((s) => s.peak);
const PEAK_END = sample.slots.findLastIndex((s) => s.peak) + 1;
const LABEL = "font-mono text-[0.6875rem] leading-4 text-ink-3";

export function DayStrip() {
  const [view, setView] = useState<View>("usual");
  const [hover, setHover] = useState<number | null>(null);
  const touched = useRef(false);
  const reduce = useReducedMotion();
  const bars = VIEWS[view];
  const monthName = MONTHS[sample.month - 1];

  // Show the change once, shortly after the page opens, unless the visitor got there first or asked for less motion.
  useEffect(() => {
    if (reduce) return;
    const timer = window.setTimeout(() => {
      if (!touched.current) setView("plan");
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [reduce]);

  const choose = (next: View) => {
    touched.current = true;
    setView(next);
  };
  const transition = (i: number) => (reduce ? { duration: 0 } : { duration: 0.75, ease: EASE, delay: i * 0.012 });
  const bill = view === "usual" ? sample.bills.usual : sample.bills.plan;
  const units = view === "usual" ? sample.bills.units.usual : sample.bills.units.plan;
  const tip = hover == null ? null : sample.slots[hover];

  return (
    <div className="overflow-hidden rounded-lg border border-rule bg-surface shadow-[0_1px_0_var(--rule),0_28px_56px_-36px_rgb(21_23_26/0.28)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-3 sm:px-5">
        <p className="text-[0.8125rem] leading-5">
          <span className="font-medium">
            A {sample.home.city} home with {num(sample.home.pv_kwp)} kW of solar
          </span>
          <span className="text-ink-3">
            {" "}
            · {monthName} {sample.year}
          </span>
        </p>
        <Segmented<View>
          label="Show"
          size="sm"
          value={view}
          onChange={choose}
          options={[
            { value: "usual", label: "Usual day" },
            { value: "plan", label: "With the plan" },
          ]}
        />
      </div>

      <div className="px-3 pt-3 sm:px-5 sm:pt-4">
        <div className="relative h-[210px] sm:h-[250px]" onPointerLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" role="img" aria-labelledby="day-strip-title day-strip-desc">
            <title id="day-strip-title">{`One ${monthName} day, hour by hour, ${view === "usual" ? "at the usual times" : "with the plan"}`}</title>
            <desc id="day-strip-desc">
              {`Bars show the home's electricity use each hour, split into power from the grid and power from the solar panels. The pale area is the solar available. Peak hours run from ${sample.slots[PEAK_START].time} to ${sample.slots[PEAK_END % 24].time}. The table that follows has the same numbers.`}
            </desc>
            <rect x={LEFT + PEAK_START * COL} y={6} width={(PEAK_END - PEAK_START) * COL} height={BASE - 6} fill="var(--sunken)" />
            {[1, 2, 3].map((v) => (
              <line key={v} x1={LEFT} x2={W - RIGHT} y1={BASE - v * K} y2={BASE - v * K} stroke="var(--rule)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
            ))}
            <path d={HILL.area} fill="var(--sun)" fillOpacity="0.16" />
            <path d={HILL.line} fill="none" stroke="var(--sun)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            {bars.map((b, i) => (
              <g key={sample.slots[i].time} opacity={hover == null || hover === i ? 1 : 0.5} style={{ transition: "opacity 150ms" }}>
                <m.path initial={false} animate={{ d: b.own }} transition={transition(i)} fill="var(--sun)" />
                <m.path initial={false} animate={{ d: b.grid }} transition={transition(i)} fill="var(--ink)" />
              </g>
            ))}
            <line x1={LEFT} x2={W - RIGHT} y1={BASE} y2={BASE} stroke="var(--rule-strong)" vectorEffect="non-scaling-stroke" />
            {sample.slots.map((s, i) => (
              <rect key={s.time} x={LEFT + i * COL} y={0} width={COL} height={H} fill="transparent" onPointerEnter={() => setHover(i)} />
            ))}
          </svg>

          {/* labels */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <span className={`${LABEL} absolute`} style={{ left: 0, top: pctY(BASE - 3 * K), transform: "translateY(-115%)" }}>
              kW
            </span>
            {[1, 2, 3].map((v) => (
              <span key={v} className={`${LABEL} absolute text-right`} style={{ left: 0, width: pctX(LEFT - 8), top: pctY(BASE - v * K), transform: "translateY(-50%)" }}>
                {v}
              </span>
            ))}
            <span
              className="absolute whitespace-nowrap text-center font-mono text-[0.6875rem] uppercase leading-[0.875rem] tracking-[0.05em] text-ink-2"
              style={{ left: pctX(LEFT + PEAK_START * COL), width: pctX((PEAK_END - PEAK_START) * COL), top: pctY(10) }}
            >
              Peak
              <br />
              <span className="normal-case tracking-normal">Rs {fixed(sample.prices.peak, 2)}</span>
            </span>
            <span
              className="absolute whitespace-nowrap font-mono text-[0.6875rem] leading-[0.875rem] text-ink-3"
              style={{ left: pctX(LEFT + COL), top: pctY(10) }}
            >
              Other hours
              <br />
              Rs {fixed(sample.prices.other, 2)} a unit
            </span>
            {sample.slots.map((s, i) =>
              i % 3 === 0 ? (
                <span key={s.time} className={`${LABEL} absolute ${i % 6 === 0 ? "" : "hidden sm:block"}`} style={{ left: pctX(colCentre(i)), top: pctY(BASE + 7), transform: "translateX(-50%)" }}>
                  {s.time}
                </span>
              ) : null,
            )}
          </div>

          {tip && hover != null && (
            <div
              role="status"
              className="pointer-events-none absolute top-1 z-10 w-48 rounded-md border border-rule bg-surface px-3 py-2 text-[0.8125rem] shadow-pop"
              style={{ left: `clamp(0px, calc(${(colCentre(hover) / W) * 100}% - 6rem), calc(100% - 12rem))` }}
            >
              <p className="font-mono text-xs text-ink-3">
                {tip.time} · Rs {fixed(tip.price, 2)} a unit{tip.peak ? " · peak" : ""}
              </p>
              <p className="mt-1 flex justify-between gap-3">
                <span className="text-ink-2">From the grid</span>
                <span className="font-medium tabular-nums">{fixed(bars[hover].gridKw, 2)} kW</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-ink-2">From the panels</span>
                <span className="font-medium tabular-nums">{fixed(bars[hover].ownKw, 2)} kW</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-ink-2">Solar available</span>
                <span className="tabular-nums">{fixed(tip.solar, 2)} kW</span>
              </p>
            </div>
          )}
        </div>

        <ul className="flex flex-wrap gap-x-4 gap-y-1 pb-4 pt-3 text-[0.75rem] text-ink-2" aria-label="Key">
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-ink" />
            From the grid
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-sun" />
            From the panels
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-[2px] border-t-[1.5px] border-sun bg-sun/15" />
            Solar available
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-[2px] bg-sunken ring-1 ring-rule-strong/60" />
            Peak hours
          </li>
        </ul>

        <div className="sr-only">
        <table>
          <caption>Electricity use each hour, in kW, {view === "usual" ? "at the usual times" : "with the plan"}</caption>
          <thead>
            <tr>
              <th scope="col">Hour</th>
              <th scope="col">Price a unit</th>
              <th scope="col">From the grid</th>
              <th scope="col">From the panels</th>
              <th scope="col">Solar available</th>
            </tr>
          </thead>
          <tbody>
            {sample.slots.map((s, i) => (
              <tr key={s.time}>
                <th scope="row">{s.time}</th>
                <td>Rs {fixed(s.price, 2)}</td>
                <td>{fixed(bars[i].gridKw, 2)}</td>
                <td>{fixed(bars[i].ownKw, 2)}</td>
                <td>{fixed(s.solar, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      <div className="grid grid-cols-1 border-t border-rule sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <div className="space-y-1.5 px-4 py-4 sm:border-r sm:border-rule sm:px-5">
          <p className="text-[0.8125rem] text-ink-2">{monthName}&apos;s bill, estimated</p>
          <p className="relative h-[2.125rem]" aria-live="polite">
            <AnimatePresence mode="popLayout" initial={false}>
              <m.span
                key={view}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.35, ease: EASE }}
                className="figure absolute left-0 top-0 text-[2.125rem] leading-none"
              >
                {rs(bill)}
              </m.span>
            </AnimatePresence>
          </p>
          <p className="text-[0.8125rem] leading-5 text-ink-3">
            {num(units, 0)} units from the grid
            <br />
            {view === "plan" ? <span className="font-medium text-good">{rs(sample.bills.saving)} less a month</span> : "with things run at their usual times"}
          </p>
        </div>
        <div className="border-t border-rule px-4 py-4 sm:border-t-0 sm:px-5">
          <p className="text-[0.8125rem] text-ink-2">{view === "plan" ? "Moved by the plan" : "Usually run in the evening"}</p>
          <ul className="mt-2 space-y-1.5 text-[0.8125rem]">
            {sample.moved.map((item) => (
              <li key={item.name} className="flex items-baseline gap-3">
                <span className={`w-[6.5rem] shrink-0 font-mono text-[0.75rem] tabular-nums transition-colors duration-300 ${view === "plan" ? "text-ink" : "text-ink-3"}`}>
                  {view === "plan" ? item.planned : item.usual}
                </span>
                <span className="min-w-0 text-ink-2">{item.name}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
