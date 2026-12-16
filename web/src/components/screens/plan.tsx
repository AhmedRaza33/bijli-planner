"use client";

import { DayChart, LinesChart } from "@/components/charts/charts";
import { SLOT, usePalette } from "@/components/charts/palette";
import { NeedHome, WhenReady } from "@/components/app/home-guard";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/feedback";
import { Checkbox, Segmented, Select, Toggle } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icon";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { Footnote, PageHeader, Section, Stat, StatRow } from "@/components/ui/page";
import { DataTable } from "@/components/ui/table";
import type { ActionItem, PlanResponse } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { MONTHS, fixed, monthYear, num, rs, todayKey } from "@/lib/domain/format";
import { SCENARIO_SHORT, objectiveParts, planYears, problemSize, todayEntries, usualItems, type TodayEntry } from "@/lib/domain/plan";
import { useApp, useDoneTicks, usePlan } from "@/lib/state/app-state";

const ACTION_ICON: Record<ActionItem["kind"], IconName> = { charge: "battery", discharge: "battery", reserve: "battery", hold: "battery", precool: "snow" };

/** Month, weather and load-shedding: the inputs every plan is made for. Shared with the Bill screen. */
export function PlanControls({ className }: { className?: string }) {
  const { settings, updateSettings, household, meta } = useApp();
  const years = planYears();
  return (
    <div className={cx("no-print flex flex-wrap items-end gap-x-6 gap-y-4", className)}>
      <div className="flex items-end gap-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Month</span>
          <Select className="w-36" value={settings.month} onChange={(month) => updateSettings({ month })} options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))} label="Month" />
        </label>
        <Select className="w-24" value={settings.year} onChange={(year) => updateSettings({ year })} options={years.map((y) => ({ value: y, label: String(y) }))} label="Year" />
      </div>
      {(household?.pv_kwp ?? 0) > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium" id="weather-label">
            Weather
          </span>
          <Segmented
            label="Weather"
            value={settings.scenario}
            onChange={(scenario) => updateSettings({ scenario })}
            options={Object.keys(meta?.scenarios ?? SCENARIO_SHORT).map((k) => ({ value: k, label: SCENARIO_SHORT[k] ?? k }))}
          />
        </div>
      )}
      {(household?.outages.length ?? 0) > 0 && <Toggle className="pb-2.5" checked={settings.outageDay} onChange={(outageDay) => updateSettings({ outageDay })} label="A load-shedding day" />}
    </div>
  );
}

function Task({ entry, done, toggle }: { entry: TodayEntry; done: boolean; toggle: (id: string) => void }) {
  const isItem = entry.kind === "item";
  const title = isItem ? entry.item.name : entry.action.title;
  const when = isItem ? entry.item.planned_text : entry.action.when;
  const reason = isItem ? entry.item.reason : entry.action.reason;
  const saving = isItem ? entry.item.saving_rs : undefined;
  const icon: IconName = isItem ? "clock" : ACTION_ICON[entry.action.kind];
  return (
    <li className={cx("grid grid-cols-[4.75rem_minmax(0,1fr)_auto] gap-x-4 py-4 transition-opacity duration-200 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto]", done && "opacity-55")}>
      <p className="pt-0.5 font-mono text-[0.8125rem] leading-5 text-ink-2">{when.replace("–", "–​")}</p>
      <div className="min-w-0 space-y-1">
        <p className={cx("flex items-start gap-2 font-medium leading-6", done && "line-through decoration-ink-3")}>
          <Icon name={icon} size={16} className="mt-1 shrink-0 text-ink-3" />
          <span className="min-w-0">{title}</span>
        </p>
        {isItem && <p className="text-sm text-ink-2">Usually {entry.item.usual_text}</p>}
        {isItem && !entry.item.feasible && <p className="text-sm text-bad">Couldn&apos;t fit all of its hours in the window you allowed.</p>}
        <Disclosure variant="inline" summary="Why?">
          <p className="max-w-prose text-sm leading-6 text-ink-2">{reason}</p>
        </Disclosure>
      </div>
      <div className="flex flex-col items-end gap-2">
        {saving !== undefined && saving >= 0.5 && <span className="font-mono text-sm font-medium text-good">−{rs(saving)}</span>}
        <Checkbox checked={done} onChange={() => toggle(entry.id)} label="Done" ariaLabel={`Done: ${title}`} className="text-ink-2" />
      </div>
    </li>
  );
}

function Today({ plan }: { plan: PlanResponse }) {
  const [done, toggle] = useDoneTicks(todayKey());
  const entries = todayEntries(plan);
  const usual = usualItems(plan);
  const left = entries.filter((e) => !done.has(e.id)).length;
  return (
    <section aria-labelledby="today" className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 border-b border-rule pb-3">
        <h2 id="today" className="text-[1.375rem] leading-7">
          What to do
        </h2>
        {entries.length > 0 && <p className="text-sm text-ink-3">{left === 0 ? "All done" : `${left} of ${entries.length} left`}</p>}
      </div>
      {entries.length === 0 ? (
        <p className="py-5 text-[0.9375rem] leading-6 text-ink-2">Nothing to change: with this tariff and your appliances, running everything at its usual time is already the cheapest way.</p>
      ) : (
        <ol className="divide-y divide-rule">
          {entries.map((e) => (
            <Task key={e.id} entry={e} done={done.has(e.id)} toggle={toggle} />
          ))}
        </ol>
      )}
      {usual.length > 0 && (
        <Disclosure summary={`Runs at its usual time (${usual.length})`} className="border-t border-rule">
          <ul className="space-y-2 pb-2 text-sm leading-6">
            {usual.map((i) => (
              <li key={i.key}>
                <span className="font-medium">{i.name}</span> <span className="font-mono text-[0.8125rem] text-ink-2">{i.planned_text}</span> <span className="text-ink-3">· {i.reason}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </section>
  );
}

function Charts({ plan }: { plan: PlanResponse }) {
  const pal = usePalette();
  const dt = plan.meta.slot_minutes;
  const compare = [
    { key: "plan", label: "Plan", color: pal.series[SLOT.plan] },
    { key: "usual", label: "Your usual day", color: pal.series[SLOT.usual], dashed: true },
  ];
  const battery = plan.battery;
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
      <LinesChart
        title="Power from the grid"
        subtitle={`kW drawn from the grid: ${num(plan.day.import_kwh, 1)} units with the plan, ${num(plan.day.usual_import_kwh, 1)} on your usual day.`}
        rows={plan.slots.map((s) => ({ time: s.time, plan: s.import_kw, usual: s.usual_import_kw }))}
        series={compare}
        unit="kW"
        slotMinutes={dt}
      />
      {battery && (
        <LinesChart
          title="Battery charge"
          subtitle={`kWh stored in the ${num(battery.capacity_kwh, 1)} kWh battery (${battery.mode_label}). It never goes below ${num(battery.floor_kwh, 2)} kWh.`}
          rows={plan.slots.map((s) => ({ time: s.time, plan: s.battery_kwh, usual: s.usual_battery_kwh }))}
          series={compare}
          unit="kWh"
          slotMinutes={dt}
          refLines={[{ y: battery.floor_kwh, label: "Lowest allowed" }]}
          yMax={battery.capacity_kwh}
        />
      )}
      {plan.rooms.map((room) => (
        <LinesChart
          key={room.key}
          title={`${room.name}: room temperature`}
          subtitle="°C, from a simple model of the room. The plan cools earlier, when power is cheaper; while the AC is on, the room is never warmer than on your usual day."
          rows={plan.slots.map((s, t) => ({ time: s.time, plan: room.plan_c[t], usual: room.usual_c[t] }))}
          series={compare}
          unit="°C"
          digits={1}
          slotMinutes={dt}
          fromZero={false}
        />
      ))}
    </div>
  );
}

function WhyPlan({ plan }: { plan: PlanResponse }) {
  const pal = usePalette();
  const parts = objectiveParts(plan);
  const hasValue = plan.slots.some((s) => s.marginal_value != null);
  return (
    <Section
      id="why"
      title="Why this plan?"
      description={`${plan.meta.method_label}, ${plan.meta.exact ? "which finds the cheapest plan that keeps every rule" : "a fast method that finds a good plan, not always the cheapest"}. Solved in ${num(plan.meta.solve_ms, 0)} ms.`}
    >
      <div className="space-y-10">
        <div className="space-y-3">
          <h3 className="text-lg leading-7">What the planner weighs, in rupees today</h3>
          <DataTable
            columns={[
              { key: "label", label: "Part" },
              { key: "plan", label: "Plan", num: true, format: (v) => rs(v as number, 0) },
              { key: "habits", label: "Usual day", num: true, format: (v) => rs(v as number, 0) },
            ]}
            rows={parts}
            rowKey={(r) => r.key}
          />
          <Footnote>
            “Moving appliances” is a small charge per hour moved, so nothing moves unless it saves money. The day&apos;s electricity cost uses the marginal price of each unit; the monthly bill adds
            slabs, fixed charges and taxes.
          </Footnote>
        </div>
        {hasValue && (
          <LinesChart
            title="What one more unit costs, hour by hour"
            subtitle="From the linear program's dual values: the grid price, and what one extra unit of demand would really add to today's cost in the plan (lower in solar hours, when spare solar would be exported or wasted)."
            rows={plan.slots.map((s) => ({ time: s.time, price: s.price, value: s.grid_on ? s.marginal_value : null }))}
            series={[
              { key: "price", label: "Grid price", color: pal.series[0] },
              { key: "value", label: "Cost of one more unit in the plan", color: pal.series[1], dashed: true },
            ]}
            unit="Rs/unit"
            slotMinutes={plan.meta.slot_minutes}
            step
            fromZero={false}
            footer={plan.slots.some((s) => !s.grid_on) ? <Footnote>Load-shedding hours are left out: with the grid off, one more unit can only come from the battery, or not at all.</Footnote> : undefined}
          />
        )}
        <ul className="space-y-2 border-l-2 border-rule pl-4 text-sm leading-6 text-ink-2">
          <li>{plan.meta.class_reason}</li>
          <li>{plan.meta.prices_note}</li>
          {plan.meta.k_note && <li>{plan.meta.k_note}</li>}
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
          <li className="font-mono text-[0.8125rem] text-ink-3">Problem size: {problemSize(plan)}.</li>
        </ul>
      </div>
    </Section>
  );
}

function PlanBody() {
  const { household, settings, requestPlan } = useApp();
  const state = usePlan();
  if (!household) return <NeedHome what="your plan" />;
  const plan = state?.data;
  const fresh = state?.status === "ok";
  const solar = plan ? plan.day.solar_kwh > 0 : false;

  return (
    <div className="space-y-10">
      <PageHeader eyebrow={household.name} title="Today's plan" intro={`A typical ${monthYear(settings.year, settings.month)} day: what to run when, and what it saves.`} actions={<PlanControls />} />

      {state?.status === "error" && <ErrorBox error={state.error} onRetry={() => requestPlan(true)} />}
      {state?.status === "loading" && !plan && <Loading text="Planning your day…" className="py-24" />}

      {plan && (
        <div className={cx("space-y-12 transition-opacity duration-200", !fresh && "opacity-55")} aria-busy={!fresh}>
          {plan.violations.length > 0 && (
            <Notice tone="critical" title="The plan breaks a rule. Please report this.">
              <ul className="list-disc pl-5">
                {plan.violations.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            </Notice>
          )}

          <div className="space-y-3">
            <StatRow>
              {plan.monthly_saving_rs >= 1 ? (
                <Stat size="lg" tone="good" label="Saved this month by following the plan" value={rs(plan.monthly_saving_rs)} sub={`About ${rs(plan.day.saving_rs)} on a day like this`} />
              ) : (
                <Stat size="lg" label="Saved this month by following the plan" value="Rs 0" sub="Your usual times are already the cheapest" />
              )}
              <Stat label="Bill with the plan" value={rs(plan.bills.plan.net_cost)} sub={`Instead of ${rs(plan.bills.habits.net_cost)}`} />
              <Stat
                label={solar ? "Solar used at home" : "Units from the grid today"}
                value={solar ? `${num(plan.day.self_use_kwh, 1)} of ${num(plan.day.solar_kwh, 1)} kWh` : `${num(plan.day.import_kwh, 1)} kWh`}
                sub={solar ? `${num(plan.day.export_kwh, 1)} kWh to the grid` : `${num(plan.day.usual_import_kwh, 1)} on your usual day`}
              />
            </StatRow>
            <Footnote className="flex items-start gap-1.5">
              <Icon name="info" size={14} className="mt-[3px] shrink-0" />
              {plan.meta.estimate_notice}
            </Footnote>
            {plan.warnings.length > 0 && (
              <div className="space-y-2 pt-2">
                {plan.warnings.map((w) => (
                  <Notice key={w} tone="warning">
                    {w}
                  </Notice>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <Today plan={plan} />
            <div className="min-w-0">
              <DayChart plan={plan} />
            </div>
          </div>

          <Charts plan={plan} />
          <WhyPlan plan={plan} />

          <Footnote>
            Rates: {plan.meta.tariff.name} ({plan.meta.tariff.source_ref}), in effect from {plan.meta.tariff.effective_from}. {fixed(plan.meta.slot_minutes, 0)}-minute slots.
          </Footnote>
        </div>
      )}
    </div>
  );
}

export function PlanScreen() {
  return (
    <WhenReady>
      <PlanBody />
    </WhenReady>
  );
}
