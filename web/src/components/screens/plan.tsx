"use client";

import { useState } from "react";
import { DayChart, LinesChart } from "@/components/charts/charts";
import { SLOT, usePalette } from "@/components/charts/palette";
import { NeedHome, WhenReady } from "@/components/app/home-guard";
import { Button, ButtonLink } from "@/components/ui/button";
import Link from "next/link";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/feedback";
import { Checkbox, Segmented, Select, Toggle } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icon";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { Badge, Footnote, PageHeader, Section, Stat, StatRow } from "@/components/ui/page";
import { DataTable } from "@/components/ui/table";
import type { ActionItem, PlanResponse } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { MONTHS, fixed, hourLabel, monthYear, num, rs, todayKey } from "@/lib/domain/format";
import { SCENARIO_SHORT, objectiveParts, peakSummary, planYears, problemSize, todayEntries, usualItems, type TodayEntry } from "@/lib/domain/plan";
import { MATCH_LABEL, billedUnits, seasonOf } from "@/lib/domain/household";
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

/** One change to make, in plain words, for the short list. */
interface Change {
  id: string;
  icon: IconName;
  title: string;
  detail: string;
  saving: number | null;
}

function changesFrom(plan: PlanResponse): Change[] {
  const moved: Change[] = plan.items
    .filter((i) => i.moved && i.feasible)
    .sort((x, y) => y.saving_rs - x.saving_rs)
    .map((i) => ({
      id: `item:${i.key}`,
      icon: "clock",
      // "15:00-16:00" reads as "at"; "1 h between 15:00 and 17:00" as "for".
      title: `Run the ${i.name.split(" (")[0].split(",")[0].toLowerCase()} ${i.planned_text.includes("between") ? "for" : "at"} ${i.planned_text.replace(/(\d)-(\d)/g, "$1–$2")}`,
      detail: `instead of ${i.usual_text.replace(/(\d)-(\d)/g, "$1–$2")}`,
      saving: i.saving_rs >= 0.5 ? i.saving_rs : null,
    }));
  const actions: Change[] = plan.actions.map((a) => ({ id: `action:${a.kind}:${a.when}`, icon: ACTION_ICON[a.kind], title: a.title, detail: a.when, saving: null }));
  return [...moved, ...actions];
}

function PeakHours({ plan }: { plan: PlanResponse }) {
  const { household, settings } = useApp();
  if (!household) return null;
  const p = peakSummary(plan, household.appliances, settings.month);
  const window = `${hourLabel(p.window[0])}–${hourLabel(p.window[1])}`;
  const solar = plan.day.solar_kwh > 0;
  const heavy = p.heavy.slice(0, 4);
  return (
    <section aria-labelledby="peak-hours" className="space-y-4 rounded-lg border border-rule bg-surface p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-sunken text-ink-2">
          <Icon name="clock" size={18} />
        </span>
        <div className="min-w-0 space-y-1">
          <h2 id="peak-hours" className="text-[1.25rem] leading-7">
            Peak hours: {window}
          </h2>
          {p.tou ? (
            <p className="text-[0.9375rem] leading-6 text-ink-2">
              Your meter is time-of-use, so each unit in these hours costs <span className="font-medium text-ink">{rs(p.peakRate, 2)}</span> instead of {rs(p.otherRate, 2)}. With the plan you take{" "}
              {num(p.planPeakUnits, 1)} units from the grid in peak hours a day, instead of {num(p.usualPeakUnits, 1)}.
            </p>
          ) : (
            <p className="text-[0.9375rem] leading-6 text-ink-2">
              Your {num(household.sanctioned_load_kw)} kW connection pays <span className="font-medium text-ink">{rs(p.peakRate, 2)}</span> a unit at every hour, so peak hours cost no more per
              unit. Higher peak rates apply only to time-of-use meters, from 5 kW. {solar ? "But there is no sun in these hours, so what runs then comes from the grid." : "Every unit still counts towards your slab."}
            </p>
          )}
        </div>
      </div>
      {heavy.length > 0 && (p.tou || solar) && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Heavy appliances you run in these hours</p>
          <ul className="divide-y divide-rule border-y border-rule">
            {heavy.map((a) => (
              <li key={a.name} className="flex items-baseline justify-between gap-4 py-2.5 text-[0.9375rem]">
                <span className="min-w-0">
                  {a.name} <span className="text-sm text-ink-3">
                    {num(a.kw, 1)} kW, {num(a.peakHours, 1)} h in peak
                  </span>
                </span>
                <span className="shrink-0 text-right font-mono text-sm text-bad">
                  {p.tou ? "+" : ""}
                  {rs(a.extraRs)}
                  <span className="text-ink-3"> a day{p.tou ? " extra" : " from the grid"}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[0.8125rem] text-ink-3">
            {p.tou ? "The extra over running them at other times." : "At your slab rate."} Worked out from each appliance&apos;s usual start time and hours.
          </p>
        </div>
      )}
    </section>
  );
}

/** The bills as a reference: how the units the plan starts from compare with what the meter recorded. */
function BillReference({ plan }: { plan: PlanResponse }) {
  const { household } = useApp();
  if (!household) return null;
  const season = seasonOf(plan.meta.month);
  const billed = billedUnits(household.bills, season);
  if (billed == null) return null;
  const listed = plan.usage.habits.import_kwh;
  const gap = (listed - billed) / Math.max(billed, 1);
  const match = Math.abs(gap) <= 0.2 ? "close" : gap > 0 ? "high" : "low";
  return (
    <section aria-label="Compared with your bills" className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-rule bg-surface px-5 py-4">
      <Badge tone={match === "close" ? "good" : "warn"}>{MATCH_LABEL[match]}</Badge>
      <p className="min-w-0 flex-1 text-[0.9375rem] leading-6 text-ink-2">
        These figures start from your appliance list: about <span className="font-medium text-ink">{num(listed, 0)} units</span> a month from the grid
        {household.pv_kwp > 0 ? " after your solar" : ""}. Your {season} bills show about <span className="font-medium text-ink">{num(billed, 0)}</span>.
        {match === "high" && " If the list is right, you can expect a higher bill; if not, check its hours."}
        {match === "low" && " An appliance may be missing, or some hours too short."}{" "}
        {match !== "close" && (
          <Link href="/setup/appliances" className="link">
            Check the appliances
          </Link>
        )}
      </p>
    </section>
  );
}

const SHORT_LIST = 4;

function Summary({ plan }: { plan: PlanResponse }) {
  const { settings } = useApp();
  const saving = plan.monthly_saving_rs;
  const now = plan.bills.habits.net_cost;
  const after = plan.bills.plan.net_cost;
  const changes = changesFrom(plan);
  const [more, setMore] = useState(false);
  const shown = more ? changes : changes.slice(0, SHORT_LIST);
  const g = plan.guard;
  const month = MONTHS[settings.month - 1];

  return (
    <div className="space-y-8">
      <section aria-label="Your saving" className="rounded-xl border border-rule bg-surface p-6 sm:p-8">
        {saving >= 1 ? (
          <>
            <p className="text-[1.0625rem] text-ink-2">You can save about</p>
            <p className="figure mt-1 text-[3.25rem] leading-none text-good sm:text-[4rem]">{rs(saving)}</p>
            <p className="mt-2 text-[1.0625rem] text-ink-2">on your {month} bill</p>
          </>
        ) : (
          <>
            <p className="figure text-[2rem] leading-tight sm:text-[2.5rem]">You&apos;re already doing well</p>
            <p className="mt-2 max-w-prose text-[1.0625rem] text-ink-2">With your appliances and this tariff, running things at their usual time is already the cheapest way.</p>
          </>
        )}
        <div className="mt-7 grid grid-cols-2 gap-4 border-t border-rule pt-6 sm:max-w-md">
          <div>
            <p className="text-sm text-ink-3">Your bill now, by your list</p>
            <p className="figure text-[1.625rem] leading-tight">{rs(now)}</p>
          </div>
          <div>
            <p className="text-sm text-ink-3">With these changes</p>
            <p className="figure text-[1.625rem] leading-tight text-good">{rs(after)}</p>
          </div>
        </div>
      </section>

      <BillReference plan={plan} />

      {plan.violations.length > 0 && (
        <Notice tone="critical" title="The plan breaks a rule. Please report this.">
          <ul className="list-disc pl-5">
            {plan.violations.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </Notice>
      )}

      {changes.length > 0 && (
        <section aria-labelledby="how-to-save" className="space-y-3">
          <h2 id="how-to-save" className="text-[1.375rem] leading-7">
            How to save
          </h2>
          <ol className="divide-y divide-rule rounded-lg border border-rule bg-surface">
            {shown.map((c, i) => (
              <li key={c.id} className="flex items-start gap-4 px-5 py-4">
                <span className="figure mt-0.5 w-5 shrink-0 text-lg text-ink-3" aria-hidden>
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-6">{c.title}</p>
                  <p className="text-sm text-ink-2">{c.detail}</p>
                </div>
                {c.saving != null && (
                  <p className="shrink-0 text-right">
                    <span className="block font-mono text-sm font-medium text-good">−{rs(c.saving)}</span>
                    <span className="text-[0.75rem] text-ink-3">a day</span>
                  </p>
                )}
              </li>
            ))}
          </ol>
          {changes.length > SHORT_LIST && (
            <Button variant="ghost" size="sm" onClick={() => setMore((m) => !m)}>
              {more ? "Show fewer" : `Show ${changes.length - SHORT_LIST} more`}
            </Button>
          )}
        </section>
      )}

      <PeakHours plan={plan} />

      {g?.worth_it && (
        <Notice tone="good" title={`Stay under ${g.limit} units`}>
          {g.message}
        </Notice>
      )}

      {plan.warnings.filter((w) => w !== plan.meta.k_note).length > 0 && (
        <div className="space-y-2">
          {plan.warnings.filter((w) => w !== plan.meta.k_note).map((w) => (
            <Notice key={w} tone="warning">
              {w}
            </Notice>
          ))}
        </div>
      )}

      <Footnote className="flex items-start gap-1.5">
        <Icon name="info" size={14} className="mt-[3px] shrink-0" />
        {plan.meta.estimate_notice}
      </Footnote>
    </div>
  );
}

function Details({ plan }: { plan: PlanResponse }) {
  const solar = plan.day.solar_kwh > 0;
  return (
    <div className="space-y-12">
      <div className="space-y-3">
        <PlanControls />
        <StatRow>
          <Stat label="Saved on a day like this" value={rs(plan.day.saving_rs)} tone="good" />
          <Stat label="Bill with the plan" value={rs(plan.bills.plan.net_cost)} sub={`Instead of ${rs(plan.bills.habits.net_cost)}`} />
          <Stat
            label={solar ? "Solar used at home" : "Units from the grid today"}
            value={solar ? `${num(plan.day.self_use_kwh, 1)} of ${num(plan.day.solar_kwh, 1)} kWh` : `${num(plan.day.import_kwh, 1)} kWh`}
            sub={solar ? `${num(plan.day.export_kwh, 1)} kWh to the grid` : `${num(plan.day.usual_import_kwh, 1)} on your usual day`}
          />
        </StatRow>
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
  );
}

function PlanBody() {
  const { household, settings, requestPlan } = useApp();
  const state = usePlan();
  const [detailed, setDetailed] = useState(false);
  if (!household) return <NeedHome what="your plan" />;
  const plan = state?.data;
  const fresh = state?.status === "ok";

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow={household.name}
        title="Your savings"
        intro={`For a typical ${monthYear(settings.year, settings.month)}, from your bill, solar and appliances.`}
        actions={
          <ButtonLink href="/setup/solar" size="sm">
            <Icon name="edit" size={16} />
            Change my details
          </ButtonLink>
        }
      />

      {state?.status === "error" && <ErrorBox error={state.error} onRetry={() => requestPlan(true)} />}
      {state?.status === "loading" && !plan && <Loading text="Working out your savings…" className="py-24" />}

      {plan && (
        <div className={cx("space-y-10 transition-opacity duration-200", !fresh && "opacity-55")} aria-busy={!fresh}>
          <Summary plan={plan} />

          <div className="border-t border-rule pt-8">
            <Button onClick={() => setDetailed((d) => !d)} aria-expanded={detailed} aria-controls="plan-details">
              <Icon name="chevronDown" size={17} className={cx("transition-transform", detailed && "rotate-180")} />
              {detailed ? "Hide detailed info" : "Show detailed info"}
            </Button>
            {!detailed && <p className="mt-2 text-sm text-ink-3">The day hour by hour, charts, the bill line by line and how the plan was worked out.</p>}
          </div>

          {detailed && (
            <div id="plan-details">
              <Details plan={plan} />
            </div>
          )}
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
