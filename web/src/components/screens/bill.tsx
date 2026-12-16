"use client";

import { NeedHome, WhenReady } from "@/components/app/home-guard";
import { TextLink } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/feedback";
import { Icon } from "@/components/ui/icon";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { Footnote, PageHeader, Section, Stat, StatRow } from "@/components/ui/page";
import { DataTable } from "@/components/ui/table";
import type { Bill, PlanResponse } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { fixed, monthYear, num, rs } from "@/lib/domain/format";
import { billLineRows, compareRows } from "@/lib/domain/plan";
import { useApp, usePlan } from "@/lib/state/app-state";
import { PlanControls } from "./plan";

/** Every line of one bill, with the planner's note beside a line where it has one. */
export function BillLines({ bill, caption }: { bill: Bill; caption: string }) {
  return (
    <DataTable
      caption={caption}
      maxHeight={600}
      columns={[
        {
          key: "label",
          label: "Line",
          format: (_, r) => (
            <span>
              {r.label}
              {r.note && <span className="block text-[0.8125rem] leading-5 text-ink-3">{r.note}</span>}
            </span>
          ),
        },
        { key: "amount", label: "Rs", num: true, format: (v) => fixed(v as number, 0) },
      ]}
      rows={billLineRows(bill)}
      rowKey={(r, i) => `${i}:${r.label}`}
      isTotal={(r) => Boolean(r.total)}
    />
  );
}

function Compare({ plan }: { plan: PlanResponse }) {
  const { habits, plan: planned } = plan.bills;
  return (
    <Section id="side-by-side" title="Your bill, side by side" description={`${num(habits.billed_units, 0)} units with your usual habits, ${num(planned.billed_units, 0)} with the plan.`}>
      <div className="space-y-4">
        <DataTable
          caption="Your bill with your usual habits and with the plan"
          columns={[
            { key: "label", label: "" },
            { key: "habits", label: "Usual habits", num: true, format: (v) => rs(v as number) },
            { key: "plan", label: "With the plan", num: true, format: (v) => rs(v as number) },
          ]}
          rows={compareRows(habits, planned)}
          rowKey={(r) => r.label}
          isTotal={(r) => Boolean(r.total)}
        />
        {planned.peak_units > 0 && (
          <Footnote>
            Peak units: {num(habits.peak_units, 0)} usually, {num(planned.peak_units, 0)} with the plan.
          </Footnote>
        )}
        <div className="border-t border-rule">
          <Disclosure summary="Every line of the bill with the plan">
            <BillLines bill={planned} caption="Every line of the bill with the plan" />
          </Disclosure>
          <Disclosure summary="Every line with your usual habits">
            <BillLines bill={habits} caption="Every line of the bill with your usual habits" />
          </Disclosure>
        </div>
      </div>
    </Section>
  );
}

function Guard({ plan }: { plan: PlanResponse }) {
  const g = plan.guard;
  if (!g) {
    return plan.slab_note ? <Notice tone="warning">{plan.slab_note.message}</Notice> : null;
  }
  const chosen = g.actions.filter((a) => a.chosen);
  return (
    <Section id="slab" title={`Staying under ${g.limit} units`} description={`This month comes to ${num(g.units, 0)} units with the plan.`}>
      <div className="space-y-5">
        <Notice tone={g.worth_it ? "good" : "info"} title={g.worth_it ? "Worth doing" : chosen.length ? "Probably not worth it" : "Not reachable with small changes"}>
          {g.message}
        </Notice>
        {chosen.length > 0 && (
          <ul className="divide-y divide-rule border-y border-rule">
            {chosen.map((a) => (
              <li key={a.key} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
                <span className="font-medium">{a.title}</span>
                <span className="text-sm text-ink-2">
                  About {num(a.units, 0)} units, {a.comfort} comfort point{a.comfort === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Disclosure summary="How these were chosen" className="border-b border-rule">
          <div className="space-y-4">
            <p className="max-w-prose text-sm leading-6 text-ink-2">
              Each small cut-back saves some units and costs some comfort. The planner picks the set that saves at least {num(g.need, 0)} units for the least comfort: a covering knapsack, solved
              exactly by dynamic programming over {g.cells.toLocaleString()} table cells.
              {g.greedy_comfort != null && g.greedy_comfort > g.comfort && ` Picking the best units-per-comfort ratio first would have cost ${g.greedy_comfort} points instead of ${g.comfort}.`} A
              comfort point counts as {rs(g.point_rs)} a month (change this in the appliance step).
            </p>
            <DataTable
              caption="Every cut-back the planner weighed"
              columns={[
                { key: "title", label: "Cut-back" },
                { key: "units", label: "Units", num: true, format: (v) => num(v as number, 0) },
                { key: "comfort", label: "Comfort points", num: true },
                { key: "chosen", label: "Chosen", format: (v) => (v ? "Yes" : "") },
              ]}
              rows={g.actions}
              rowKey={(r) => r.key}
            />
            {g.assumptions.length > 0 && (
              <ul className="space-y-1 text-[0.8125rem] leading-5 text-ink-3">
                {g.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
          </div>
        </Disclosure>
      </div>
    </Section>
  );
}

function Sources({ plan }: { plan: PlanResponse }) {
  const t = plan.meta.tariff;
  return (
    <Section id="sources" title="Where the numbers come from">
      <ul className="space-y-3 text-[0.9375rem] leading-6 text-ink-2">
        <li>
          Tariff: {t.name}, {t.source_ref}, notified {t.notified_on ?? "–"}, in effect from {t.effective_from}
          {t.effective_to ? ` to ${t.effective_to}` : ""} ({t.status}). <TextLink href={t.source_url}>Source</TextLink>
        </li>
        <li>{plan.meta.class_reason}</li>
        {plan.meta.k_note && <li>{plan.meta.k_note}</li>}
        <li>
          A month here mixes {plan.meta.has_outages ? `load-shedding days (${num(plan.meta.outage_share * 100, 0)}%) and normal days` : "typical days"} of {plan.meta.days} days.
        </li>
      </ul>
    </Section>
  );
}

function BillBody() {
  const { household, settings, requestPlan } = useApp();
  const state = usePlan();
  if (!household) return <NeedHome what="your bill" />;
  const plan = state?.data;
  const fresh = state?.status === "ok";
  return (
    <div className="space-y-10">
      <PageHeader eyebrow={household.name} title="Your bill" intro={`Estimated for ${monthYear(settings.year, settings.month)}, every charge worked out from the published tariff.`} actions={<PlanControls />} />
      {state?.status === "error" && <ErrorBox error={state.error} onRetry={() => requestPlan(true)} />}
      {state?.status === "loading" && !plan && <Loading text="Working out the bill…" className="py-24" />}
      {plan && (
        <div className={cx("space-y-12 transition-opacity duration-200", !fresh && "opacity-55")} aria-busy={!fresh}>
          <div className="space-y-3">
            <StatRow>
              <Stat
                size="lg"
                label="With the plan"
                value={rs(plan.bills.plan.net_cost)}
                sub={plan.bills.plan_range ? `${rs(Math.min(...plan.bills.plan_range))} to ${rs(Math.max(...plan.bills.plan_range))}, depending on the weather` : undefined}
              />
              <Stat label="With your usual habits" value={rs(plan.bills.habits.net_cost)} />
              <Stat label="Saving" tone="good" value={rs(plan.bills.habits.net_cost - plan.bills.plan.net_cost)} sub="A month" />
            </StatRow>
            <Footnote className="flex items-start gap-1.5">
              <Icon name="info" size={14} className="mt-[3px] shrink-0" />
              <span>
                {plan.meta.estimate_notice} Energy charges ({rs(plan.bills.plan.energy_charges)}) are only part of what you pay: fixed charges, adjustments and taxes are added on top.
              </span>
            </Footnote>
            {plan.bills.plan.warnings.length > 0 && (
              <div className="space-y-2 pt-2">
                {plan.bills.plan.warnings.map((w) => (
                  <Notice key={w} tone="warning">
                    {w}
                  </Notice>
                ))}
              </div>
            )}
          </div>
          <Compare plan={plan} />
          <Guard plan={plan} />
          <Sources plan={plan} />
        </div>
      )}
    </div>
  );
}

export function BillScreen() {
  return (
    <WhenReady>
      <BillBody />
    </WhenReady>
  );
}
