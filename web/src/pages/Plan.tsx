import { Link } from "react-router-dom";
import { DayChart, LinesChart, usePalette, SLOT, DataTable } from "../components/charts";
import { Card, ErrorBox, Icon, Loading, Notice, Segmented, Select, Stat, Toggle } from "../components/ui";
import { MONTHS, fixed, monthYear, num, rs, todayKey } from "../lib";
import { useApp, useDoneTicks, usePlan } from "../state";
import type { ActionItem, PlanResponse, ScheduleItem } from "../types";

const SCENARIO_SHORT: Record<string, string> = { typical: "Typical", clear: "Clear", bad: "Hazy" };
const ACTION_ICON: Record<ActionItem["kind"], string> = { charge: "battery", discharge: "battery", reserve: "battery", hold: "battery", precool: "snow" };
const PART_LABEL: Record<string, string> = {
  money: "Electricity cost",
  shift: "Moving appliances from their usual time",
  wear: "Battery wear",
  demand: "Demand charge",
  unserved: "Backup circuit left without power",
  reserve: "Going below the battery reserve",
  comfort: "Comfort",
};

export function PlanControls() {
  const { settings, updateSettings, household, meta } = useApp();
  const now = new Date().getFullYear();
  const years = [now - 1, now, now + 1].filter((y) => y >= 2026);
  return (
    <div className="card flat no-print">
      <div className="grid-3" style={{ alignItems: "end" }}>
        <div className="field">
          <span>Month</span>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <Select value={settings.month} onChange={(month) => updateSettings({ month })} options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))} label="Month" />
            <Select value={settings.year} onChange={(year) => updateSettings({ year })} options={years.map((y) => ({ value: y, label: String(y) }))} label="Year" />
          </div>
        </div>
        {(household?.pv_kwp ?? 0) > 0 && (
          <div className="field">
            <span>Weather</span>
            <Segmented
              label="Weather"
              value={settings.scenario}
              onChange={(scenario) => updateSettings({ scenario })}
              options={Object.keys(meta?.scenarios ?? SCENARIO_SHORT).map((k) => ({ value: k, label: SCENARIO_SHORT[k] ?? k }))}
            />
          </div>
        )}
        {(household?.outages.length ?? 0) > 0 && (
          <Toggle checked={settings.outageDay} onChange={(outageDay) => updateSettings({ outageDay })} label="A load-shedding day" />
        )}
      </div>
    </div>
  );
}

export function NeedHome() {
  return (
    <Card title="Set up your home first">
      <p className="muted">The plan needs your connection and appliances.</p>
      <div className="row" style={{ marginTop: 12 }}>
        <Link className="btn primary" to="/start">
          Start
        </Link>
      </div>
    </Card>
  );
}

function Task({ id, done, toggle, icon, when, title, sub, saving, reason, warn }: { id: string; done: boolean; toggle: (id: string) => void; icon: string; when: string; title: string; sub?: string; saving?: number; reason: string; warn?: string }) {
  return (
    <div className={`task ${done ? "done" : ""}`}>
      <span className="kind-icon">
        <Icon name={icon} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="when">{when}</div>
        <div className="title">{title}</div>
        {sub && <div className="muted small">{sub}</div>}
        {warn && <div className="small" style={{ color: "var(--critical-text)" }}>{warn}</div>}
        <details className="why">
          <summary>Why?</summary>
          <p className="small">{reason}</p>
        </details>
      </div>
      <div className="stack-sm" style={{ alignItems: "flex-end" }}>
        {saving !== undefined && saving >= 0.5 && <span className="saving">{rs(saving)}</span>}
        <label className="check small">
          <input type="checkbox" checked={done} onChange={() => toggle(id)} aria-label={`Done: ${title}`} />
          Done
        </label>
      </div>
    </div>
  );
}

function Today({ plan }: { plan: PlanResponse }) {
  const [done, toggle] = useDoneTicks(todayKey());
  const moved = plan.items.filter((i) => i.moved);
  const usual = plan.items.filter((i) => !i.moved);
  type Entry = { slot: number; item?: ScheduleItem; action?: ActionItem; index: number };
  const entries: Entry[] = [
    ...moved.map((item, index) => ({ slot: item.first_slot ?? 0, item, index })),
    ...plan.actions.map((action, index) => ({ slot: action.first_slot, action, index })),
  ].sort((a, b) => a.slot - b.slot);
  return (
    <Card title="What to do" subtitle={entries.length ? "In time order. Tick them off as you go." : undefined}>
      {entries.length === 0 && (
        <p className="muted">Nothing to change: with this tariff and your appliances, running everything at its usual time is already the cheapest way.</p>
      )}
      {entries.map((e) =>
        e.item ? (
          <Task
            key={`item:${e.item.key}`}
            id={`item:${e.item.key}`}
            done={done.has(`item:${e.item.key}`)}
            toggle={toggle}
            icon="clock"
            when={e.item.planned_text}
            title={e.item.name}
            sub={`Usually ${e.item.usual_text}`}
            saving={e.item.saving_rs}
            reason={e.item.reason}
            warn={e.item.feasible ? undefined : "Couldn't fit all of its hours in the window you allowed."}
          />
        ) : (
          <Task
            key={`action:${e.index}`}
            id={`action:${e.action!.kind}:${e.action!.when}`}
            done={done.has(`action:${e.action!.kind}:${e.action!.when}`)}
            toggle={toggle}
            icon={ACTION_ICON[e.action!.kind]}
            when={e.action!.when}
            title={e.action!.title}
            reason={e.action!.reason}
          />
        ),
      )}
      {usual.length > 0 && (
        <details className="why">
          <summary>Runs at its usual time ({usual.length})</summary>
          <ul className="plain small">
            {usual.map((i) => (
              <li key={i.key}>
                <strong>{i.name}</strong> {i.planned_text} — <span className="muted">{i.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function Charts({ plan }: { plan: PlanResponse }) {
  const pal = usePalette();
  const dt = plan.meta.slot_minutes;
  const compare = [
    { key: "plan", label: "Plan", color: pal.series[SLOT.plan] },
    { key: "usual", label: "Your usual day", color: pal.series[SLOT.usual], dashed: true },
  ];
  const importRows = plan.slots.map((s) => ({ time: s.time, plan: s.import_kw, usual: s.usual_import_kw }));
  const battery = plan.battery;
  return (
    <>
      <DayChart plan={plan} />
      <LinesChart
        title="Power from the grid"
        subtitle={`kW drawn from the grid: ${num(plan.day.import_kwh, 1)} units with the plan, ${num(plan.day.usual_import_kwh, 1)} on your usual day.`}
        rows={importRows}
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
    </>
  );
}

function WhyPlan({ plan }: { plan: PlanResponse }) {
  const pal = usePalette();
  const parts = Object.keys(plan.objective.plan).filter((k) => Math.abs(plan.objective.plan[k]) > 0.005 || Math.abs(plan.objective.habits[k]) > 0.005);
  const hasValue = plan.slots.some((s) => s.marginal_value != null);
  return (
    <Card title="Why this plan?" subtitle={`${plan.meta.method_label}, ${plan.meta.exact ? "which finds the cheapest plan that keeps every rule" : "a fast method that finds a good plan, not always the cheapest"}. Solved in ${num(plan.meta.solve_ms, 0)} ms.`}>
      <div className="stack">
        <div>
          <h3>What the planner weighs, in rupees today</h3>
          <div style={{ marginTop: 8 }}>
            <DataTable
              columns={[
                { key: "part", label: "Part" },
                { key: "plan", label: "Plan", num: true, format: (v) => rs(v as number, 0) },
                { key: "habits", label: "Usual day", num: true, format: (v) => rs(v as number, 0) },
              ]}
              rows={parts.map((k) => ({ part: PART_LABEL[k] ?? k, plan: plan.objective.plan[k], habits: plan.objective.habits[k] }))}
            />
          </div>
          <p className="footnote">
            “Moving appliances” is a small charge per hour moved, so nothing moves unless it saves money. The day's electricity cost uses the marginal
            price of each unit; the monthly bill below adds slabs, fixed charges and taxes.
          </p>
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
            footer={
              plan.slots.some((s) => !s.grid_on) ? (
                <p className="footnote">Load-shedding hours are left out: with the grid off, one more unit can only come from the battery, or not at all.</p>
              ) : undefined
            }
          />
        )}
        <ul className="plain small">
          <li>{plan.meta.class_reason}</li>
          <li>{plan.meta.prices_note}</li>
          {plan.meta.k_note && <li>{plan.meta.k_note}</li>}
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
          <li>
            Problem size: {Object.entries(plan.meta.stats)
              .map(([k, v]) => `${v} ${k}`)
              .join(", ")}
            .
          </li>
        </ul>
      </div>
    </Card>
  );
}

export default function PlanPage() {
  const { household, settings, requestPlan } = useApp();
  const state = usePlan();
  if (!household) return <NeedHome />;
  const plan = state?.data;
  const fresh = state?.status === "ok";
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Today's plan</h1>
        <p className="muted">
          A typical {monthYear(settings.year, settings.month)} day for {household.name}.
        </p>
      </div>
      <PlanControls />
      {state?.status === "error" && <ErrorBox error={state.error} onRetry={() => requestPlan(true)} />}
      {state?.status === "loading" && !plan && <Loading text="Planning your day…" />}
      {plan && (
        <div className="stack" style={{ opacity: fresh ? 1 : 0.55, transition: "opacity .2s" }} aria-busy={!fresh}>
          {plan.violations.length > 0 && (
            <Notice tone="critical" title="The plan breaks a rule — please report this">
              <ul>
                {plan.violations.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            </Notice>
          )}
          <Card>
            <div className="grid-3">
              <div className="hero">
                <span className="muted small">Following the plan this month</span>
                {plan.monthly_saving_rs >= 1 ? (
                  <>
                    <span className="value good-text">{rs(plan.monthly_saving_rs)}</span>
                    <span className="muted small">saved, about {rs(plan.day.saving_rs)} on a day like this</span>
                  </>
                ) : (
                  <>
                    <span className="value">Rs 0</span>
                    <span className="muted small">your usual times are already the cheapest</span>
                  </>
                )}
              </div>
              <Stat label="Bill with the plan" value={rs(plan.bills.plan.net_cost)} sub={`instead of ${rs(plan.bills.habits.net_cost)}`} />
              <Stat
                label={plan.day.solar_kwh > 0 ? "Solar used at home" : "Units from the grid today"}
                value={plan.day.solar_kwh > 0 ? `${num(plan.day.self_use_kwh, 1)} of ${num(plan.day.solar_kwh, 1)} kWh` : `${num(plan.day.import_kwh, 1)} kWh`}
                sub={plan.day.solar_kwh > 0 ? `${num(plan.day.export_kwh, 1)} kWh to the grid` : `${num(plan.day.usual_import_kwh, 1)} on your usual day`}
              />
            </div>
            <p className="footnote">
              <Icon name="info" size={14} /> {plan.meta.estimate_notice}
            </p>
          </Card>
          {plan.warnings.map((w) => (
            <Notice key={w} tone="warning">
              {w}
            </Notice>
          ))}
          <Today plan={plan} />
          <Charts plan={plan} />
          <WhyPlan plan={plan} />
          <p className="footnote">
            Rates: {plan.meta.tariff.name} ({plan.meta.tariff.source_ref}), in effect from {plan.meta.tariff.effective_from}. {fixed(plan.meta.slot_minutes, 0)}-minute
            slots.
          </p>
        </div>
      )}
    </div>
  );
}
