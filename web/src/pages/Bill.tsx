import { DataTable } from "../components/charts";
import { Card, ErrorBox, Icon, Loading, Notice, Stat } from "../components/ui";
import { fixed, monthYear, num, rs } from "../lib";
import { useApp, usePlan } from "../state";
import type { Bill, PlanResponse } from "../types";
import { NeedHome, PlanControls } from "./Plan";

const GROUPS: [string, string][] = [
  ["energy", "Energy charges"],
  ["fixed", "Fixed charges"],
  ["adjustment", "Adjustments"],
  ["tax", "Taxes and duties"],
];

function byGroup(bill: Bill, group: string): number {
  return bill.lines.filter((l) => l.group === group).reduce((sum, l) => sum + l.amount, 0);
}

export function BillLines({ bill }: { bill: Bill }) {
  return (
    <DataTable
      maxHeight={600}
      columns={[
        { key: "label", label: "Line" },
        { key: "amount", label: "Rs", num: true, format: (v) => fixed(v as number, 0) },
      ]}
      rows={[
        ...bill.lines.map((l) => ({ label: l.note ? `${l.label} — ${l.note}` : l.label, amount: l.amount })),
        { label: "Payable", amount: bill.payable, _total: true },
        ...(bill.export_credit > 0 ? [{ label: "Credit for units exported", amount: -bill.export_credit }] : []),
      ]}
    />
  );
}

function Compare({ plan }: { plan: PlanResponse }) {
  const { habits, plan: planned } = plan.bills;
  const rows = [
    ...GROUPS.map(([key, label]) => ({ label, habits: byGroup(habits, key), plan: byGroup(planned, key) })).filter((r) => r.habits !== 0 || r.plan !== 0),
    { label: "Payable", habits: habits.payable, plan: planned.payable, _total: true },
    ...(habits.export_credit > 0 || planned.export_credit > 0 ? [{ label: "Export credit", habits: -habits.export_credit, plan: -planned.export_credit }] : []),
    { label: "You pay", habits: habits.net_cost, plan: planned.net_cost, _total: true },
  ];
  return (
    <Card title="Your bill, side by side" subtitle={`${num(habits.billed_units, 0)} units with your usual habits, ${num(planned.billed_units, 0)} with the plan.`}>
      <DataTable
        columns={[
          { key: "label", label: "" },
          { key: "habits", label: "Usual habits", num: true, format: (v) => rs(v as number) },
          { key: "plan", label: "With the plan", num: true, format: (v) => rs(v as number) },
        ]}
        rows={rows}
      />
      {planned.peak_units > 0 && (
        <p className="footnote">
          Peak units: {num(habits.peak_units, 0)} usually, {num(planned.peak_units, 0)} with the plan.
        </p>
      )}
      <details className="why">
        <summary>Every line of the bill with the plan</summary>
        <BillLines bill={planned} />
      </details>
      <details className="why">
        <summary>Every line with your usual habits</summary>
        <BillLines bill={habits} />
      </details>
    </Card>
  );
}

function Guard({ plan }: { plan: PlanResponse }) {
  const g = plan.guard;
  if (!g) {
    return plan.slab_note ? <Notice tone="warning">{plan.slab_note.message}</Notice> : null;
  }
  const chosen = g.actions.filter((a) => a.chosen);
  return (
    <Card title={`Staying under ${g.limit} units`} subtitle={`This month comes to ${num(g.units, 0)} units with the plan.`}>
      <div className="stack-sm">
        <Notice tone={g.worth_it ? "good" : "info"} title={g.worth_it ? "Worth doing" : chosen.length ? "Probably not worth it" : "Not reachable with small changes"}>
          <p>{g.message}</p>
        </Notice>
        {chosen.length > 0 && (
          <ul className="plain">
            {chosen.map((a) => (
              <li key={a.key}>
                <strong>{a.title}</strong> <span className="muted small">— about {num(a.units, 0)} units, {a.comfort} comfort point{a.comfort === 1 ? "" : "s"}</span>
              </li>
            ))}
          </ul>
        )}
        <details className="why">
          <summary>How these were chosen</summary>
          <p className="small">
            Each small cut-back saves some units and costs some comfort. We pick the set that saves at least {num(g.need, 0)} units for the least comfort:
            a covering knapsack, solved exactly by dynamic programming over {g.cells.toLocaleString()} table cells.
            {g.greedy_comfort != null && g.greedy_comfort > g.comfort && ` Picking the best units-per-comfort ratio first would have cost ${g.greedy_comfort} points instead of ${g.comfort}.`}
            {" "}A comfort point counts as {rs(g.point_rs)} a month (change this in the appliance step).
          </p>
          <DataTable
            columns={[
              { key: "title", label: "Cut-back" },
              { key: "units", label: "Units", num: true, format: (v) => num(v as number, 0) },
              { key: "comfort", label: "Comfort points", num: true },
              { key: "chosen", label: "Chosen", format: (v) => (v ? "Yes" : "") },
            ]}
            rows={g.actions as unknown as Record<string, unknown>[]}
          />
          {g.assumptions.length > 0 && (
            <ul className="plain small muted" style={{ marginTop: 8 }}>
              {g.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </details>
      </div>
    </Card>
  );
}

export default function BillPage() {
  const { household, settings, requestPlan } = useApp();
  const state = usePlan();
  if (!household) return <NeedHome />;
  const plan = state?.data;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Your bill</h1>
        <p className="muted">Estimated for {monthYear(settings.year, settings.month)}, every charge worked out from the published tariff.</p>
      </div>
      <PlanControls />
      {state?.status === "error" && <ErrorBox error={state.error} onRetry={() => requestPlan(true)} />}
      {state?.status === "loading" && !plan && <Loading text="Working out the bill…" />}
      {plan && (
        <div className="stack" style={{ opacity: state?.status === "ok" ? 1 : 0.55 }}>
          <Card>
            <div className="grid-3">
              <div className="hero">
                <span className="muted small">With the plan</span>
                <span className="value">{rs(plan.bills.plan.net_cost)}</span>
                {plan.bills.plan_range && (
                  <span className="muted small">
                    {rs(Math.min(...plan.bills.plan_range))} to {rs(Math.max(...plan.bills.plan_range))} depending on the weather
                  </span>
                )}
              </div>
              <Stat label="With your usual habits" value={rs(plan.bills.habits.net_cost)} />
              <Stat label="Saving" value={<span className="good-text">{rs(plan.bills.habits.net_cost - plan.bills.plan.net_cost)}</span>} sub="a month" />
            </div>
            <p className="footnote">
              <Icon name="info" size={14} /> {plan.meta.estimate_notice} Energy charges ({rs(plan.bills.plan.energy_charges)}) are only part of what you pay; fixed
              charges, adjustments and taxes are added on top.
            </p>
          </Card>
          {plan.bills.plan.warnings.map((w) => (
            <Notice key={w} tone="warning">
              {w}
            </Notice>
          ))}
          <Compare plan={plan} />
          <Guard plan={plan} />
          <Card title="Where the numbers come from">
            <ul className="plain small">
              <li>
                Tariff: {plan.meta.tariff.name}, {plan.meta.tariff.source_ref}, notified {plan.meta.tariff.notified_on ?? "–"}, in effect from {plan.meta.tariff.effective_from}
                {plan.meta.tariff.effective_to ? ` to ${plan.meta.tariff.effective_to}` : ""} ({plan.meta.tariff.status}).{" "}
                <a href={plan.meta.tariff.source_url} target="_blank" rel="noreferrer">
                  Source
                </a>
              </li>
              <li>{plan.meta.class_reason}</li>
              {plan.meta.k_note && <li>{plan.meta.k_note}</li>}
              <li>
                A month here mixes {plan.meta.has_outages ? `load-shedding days (${num(plan.meta.outage_share * 100, 0)}%) and normal days` : "typical days"} of{" "}
                {plan.meta.days} days.
              </li>
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}
