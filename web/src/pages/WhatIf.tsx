import { useState } from "react";
import { api } from "../api";
import { PairBars, SLOT, usePalette } from "../components/charts";
import { Card, ErrorBox, Field, Icon, Loading, Notice, NumberInput, Segmented, Select, Stat } from "../components/ui";
import { MONTHS_SHORT, fixed, monthYear, num, rs } from "../lib";
import { useApp } from "../state";
import type { WhatIfResult } from "../types";
import { NeedHome } from "./Plan";

type Kind = "panels" | "battery" | "inverter_ac" | "tariff";

const ICONS: Record<Kind, string> = { panels: "sun", battery: "battery", inverter_ac: "snow", tariff: "bill" };
const BLURB: Record<Kind, string> = {
  panels: "Add panels, and see what they save month by month.",
  battery: "Add a battery (or a bigger one) on a UPS or hybrid inverter.",
  inverter_ac: "Swap fixed-speed ACs for inverter models.",
  tariff: "Re-price the same plans under another tariff version.",
};

export default function WhatIfPage() {
  const { household, settings, meta } = useApp();
  const pal = usePalette();
  const [kind, setKind] = useState<Kind>("panels");
  const [panels, setPanels] = useState({ add_kwp: 3, export_mode: "net_billing", cost_rs: 330000 as number | null });
  const [battery, setBattery] = useState({ setup: "hybrid", chemistry: "lithium", capacity_kwh: 5, cost_rs: 350000 as number | null });
  const [ac, setAc] = useState({ cost_rs: 180000 as number | null });
  const [tariffId, setTariffId] = useState<string>("");
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!household) return <NeedHome />;
  const hasFixedAc = household.appliances.some((a) => (a.type_id ?? "").startsWith("ac_non_inverter_"));
  const tariffs = meta?.tariffs ?? [];

  const run = async () => {
    const change: Record<string, unknown> =
      kind === "panels" ? { kind, ...panels } : kind === "battery" ? { kind, ...battery } : kind === "inverter_ac" ? { kind, ...ac } : { kind, tariff_id: tariffId || tariffs[0]?.id };
    setBusy(true);
    setError(null);
    try {
      setResult(await api.whatIf(household, change, settings.year, settings.month));
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const rows = (result?.months ?? []).map((m) => ({ month: `${MONTHS_SHORT[m.month - 1]} ${String(m.year).slice(2)}`, before: m.before_rs, after: m.after_rs, saving: m.saving_rs }));

  return (
    <div className="stack">
      <div className="page-head">
        <h1>What if…</h1>
        <p className="muted">
          Twelve months from {monthYear(settings.year, settings.month)}, each planned the best way twice: as your home is now, and with the change.
        </p>
      </div>
      <div className="choice-grid">
        {(Object.keys(BLURB) as Kind[]).map((k) => (
          <button key={k} className="choice" aria-pressed={kind === k} onClick={() => setKind(k)}>
            <span className="kind-icon">
              <Icon name={ICONS[k]} />
            </span>
            <strong>{meta?.whatif_changes[k] ?? k}</strong>
            <span className="muted small">{BLURB[k]}</span>
          </button>
        ))}
      </div>
      <Card>
        {kind === "panels" && (
          <div className="grid-3">
            <Field label="Panels to add">
              <NumberInput value={panels.add_kwp} onChange={(v) => v != null && setPanels({ ...panels, add_kwp: v })} min={0.5} max={50} step={0.5} suffix="kWp" />
            </Field>
            <Field label="Export agreement">
              <Select
                value={panels.export_mode}
                onChange={(export_mode) => setPanels({ ...panels, export_mode })}
                options={[
                  { value: "none", label: "None" },
                  { value: "net_billing", label: "Net billing" },
                  { value: "net_metering", label: "Net metering" },
                ]}
              />
            </Field>
            <Field label="Cost, installed" hint="for the payback time">
              <NumberInput value={panels.cost_rs} onChange={(cost_rs) => setPanels({ ...panels, cost_rs })} allowEmpty min={0} max={100_000_000} step={10000} suffix="Rs" />
            </Field>
          </div>
        )}
        {kind === "battery" && (
          <div className="grid-2">
            <Field label="Inverter">
              <Segmented label="Inverter" value={battery.setup} onChange={(setup) => setBattery({ ...battery, setup })} options={[{ value: "ups", label: "UPS" }, { value: "hybrid", label: "Hybrid" }]} />
            </Field>
            <Field label="Battery type">
              <Segmented
                label="Battery type"
                value={battery.chemistry}
                onChange={(chemistry) => setBattery({ ...battery, chemistry })}
                options={[
                  { value: "lead_acid", label: "Lead-acid" },
                  { value: "lithium", label: "Lithium" },
                ]}
              />
            </Field>
            <Field label="Battery size">
              <NumberInput value={battery.capacity_kwh} onChange={(v) => v != null && setBattery({ ...battery, capacity_kwh: v })} min={0.5} max={100} step={0.5} suffix="kWh" />
            </Field>
            <Field label="Cost" hint="counts wear, and gives the payback time">
              <NumberInput value={battery.cost_rs} onChange={(cost_rs) => setBattery({ ...battery, cost_rs })} allowEmpty min={0} max={100_000_000} step={10000} suffix="Rs" />
            </Field>
          </div>
        )}
        {kind === "inverter_ac" &&
          (hasFixedAc ? (
            <div className="grid-2">
              <Field label="Cost of the new ACs" hint="for the payback time">
                <NumberInput value={ac.cost_rs} onChange={(cost_rs) => setAc({ cost_rs })} allowEmpty min={0} max={100_000_000} step={10000} suffix="Rs" />
              </Field>
            </div>
          ) : (
            <Notice>Your appliance list has no fixed-speed (non-inverter) AC to swap.</Notice>
          ))}
        {kind === "tariff" && (
          <Field label="Tariff version">
            <Select
              value={tariffId || tariffs[0]?.id || ""}
              onChange={setTariffId}
              options={tariffs.map((t) => ({ value: t.id, label: `${t.id} — ${t.source_ref} (${t.status}, from ${t.effective_from})` }))}
            />
          </Field>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" onClick={run} disabled={busy || (kind === "inverter_ac" && !hasFixedAc)}>
            Compare twelve months
          </button>
          {busy && <span className="muted small">Planning 24 months of days…</span>}
        </div>
      </Card>
      {busy && <Loading text="Comparing…" />}
      {Boolean(error) && <ErrorBox error={error} />}
      {result && (
        <>
          <Card title={result.title}>
            <div className="grid-3">
              <Stat label="Saving a year" value={<span className={result.annual_saving > 0 ? "good-text" : undefined}>{rs(result.annual_saving)}</span>} sub={`${rs(result.annual_before)} → ${rs(result.annual_after)}`} />
              <Stat
                label="Pays for itself in"
                value={result.payback_years != null ? `${fixed(result.payback_years, 1)} years` : "–"}
                sub={result.cost_rs ? `on a cost of ${rs(result.cost_rs)}, without interest or price changes` : "enter a cost to see this"}
              />
              <Stat label="Months compared" value={num(result.months.length, 0)} sub={result.months.length < 12 ? "months without a published tariff are left out" : "each planned the best way"} />
            </div>
            {result.notes.length > 0 && (
              <ul className="plain small muted" style={{ marginTop: 12 }}>
                {result.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </Card>
          <PairBars
            title="Monthly bill, as now and with the change"
            subtitle="Rupees a month, both sides planned the best way."
            rows={rows}
            xKey="month"
            unit="Rs"
            format={(v) => (Math.abs(v) >= 1000 ? `${num(v / 1000, 0)}k` : num(v, 0))}
            series={[
              { key: "before", label: "As now", color: pal.series[SLOT.usual] },
              { key: "after", label: "With the change", color: pal.series[SLOT.plan] },
            ]}
          />
        </>
      )}
    </div>
  );
}
