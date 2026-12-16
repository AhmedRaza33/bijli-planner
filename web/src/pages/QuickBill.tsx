import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type BillCheck } from "../api";
import { Card, ErrorBox, Field, Icon, Loading, Notice, NumberInput, Segmented, Select, Toggle } from "../components/ui";
import { CLASS_LABEL, MONTHS, num, rs } from "../lib";
import { useApp } from "../state";
import { BillLines } from "./Bill";

export default function QuickBill() {
  const { meta, household } = useApp();
  const now = new Date();
  const [form, setForm] = useState({
    utility: household?.utility ?? "LESCO",
    sanctioned_load_kw: household?.sanctioned_load_kw ?? 3,
    phase: household?.phase ?? 1,
    consumer_class: "auto",
    units: 250,
    peak_units: null as number | null,
    export_units: 0,
    export_mode: "none",
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    filer: true,
  });
  const [result, setResult] = useState<BillCheck | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  const tou = form.sanctioned_load_kw >= 5;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.billCheck({ ...form, peak_units: tou ? form.peak_units : null }));
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Quick bill check</h1>
        <p className="muted">The units on your bill, and we work out every charge from the published tariff.</p>
      </div>
      <Card>
        <div className="grid-2">
          <Field label="Electricity company">
            <Select value={form.utility} onChange={(utility) => set({ utility })} options={(meta?.utilities ?? []).map((u) => ({ value: u.code, label: u.name }))} />
          </Field>
          <Field label="Bill month">
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <Select value={form.month} onChange={(month) => set({ month })} options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))} label="Month" />
              <NumberInput value={form.year} onChange={(v) => v != null && set({ year: v })} min={2026} max={2100} label="Year" />
            </div>
          </Field>
          <Field label="Sanctioned load">
            <NumberInput value={form.sanctioned_load_kw} onChange={(v) => v != null && set({ sanctioned_load_kw: v })} min={0.1} max={1000} step={0.5} suffix="kW" />
          </Field>
          <Field label="Units this month">
            <NumberInput value={form.units} onChange={(v) => v != null && set({ units: v })} min={0} max={100000} suffix="kWh" />
          </Field>
          {tou && (
            <Field label="Peak units" hint="time-of-use meters show these separately">
              <NumberInput value={form.peak_units} onChange={(peak_units) => set({ peak_units })} allowEmpty min={0} max={100000} suffix="kWh" />
            </Field>
          )}
          <Field label="Phase">
            <Segmented label="Phase" value={form.phase} onChange={(phase) => set({ phase })} options={[{ value: 1, label: "Single" }, { value: 3, label: "Three" }]} />
          </Field>
        </div>
        <div style={{ marginTop: 8 }}>
          <Toggle checked={form.filer} onChange={(filer) => set({ filer })} label="Income-tax filer" />
        </div>
        <details className="why">
          <summary>Solar exports</summary>
          <div className="grid-2" style={{ marginTop: 8 }}>
            <Field label="Export agreement">
              <Select
                value={form.export_mode}
                onChange={(export_mode) => set({ export_mode })}
                options={[
                  { value: "none", label: "None" },
                  { value: "net_billing", label: "Net billing" },
                  { value: "net_metering", label: "Net metering" },
                ]}
              />
            </Field>
            <Field label="Units exported">
              <NumberInput value={form.export_units} onChange={(v) => set({ export_units: v ?? 0 })} min={0} max={100000} suffix="kWh" />
            </Field>
          </div>
        </details>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" onClick={run} disabled={busy || (tou && form.peak_units == null)}>
            Work out the bill
          </button>
          {tou && form.peak_units == null && <span className="muted small">Enter the peak units too.</span>}
        </div>
      </Card>
      {busy && <Loading />}
      {Boolean(error) && <ErrorBox error={error} />}
      {result && (
        <Card title={`About ${rs(result.bill.net_cost)}`} subtitle={`${num(result.bill.billed_units, 0)} units, billed as ${CLASS_LABEL[result.class] ?? result.class}. ${result.class_reason}`}>
          <BillLines bill={result.bill} />
          {result.bill.warnings.map((w) => (
            <div key={w} style={{ marginTop: 8 }}>
              <Notice tone="warning">{w}</Notice>
            </div>
          ))}
          <p className="footnote">
            <Icon name="info" size={14} /> Rates from {result.tariff.source_ref}, in effect from {result.tariff.effective_from}.{" "}
            <a href={result.tariff.source_url} target="_blank" rel="noreferrer">
              Source
            </a>
            . Worked out from the units you entered; your real bill can differ when the company adds adjustments announced later.
          </p>
        </Card>
      )}
      <Card>
        <div className="row between">
          <p>Want to know how to bring it down?</p>
          <Link className="btn" to="/start">
            Make a full plan
          </Link>
        </div>
      </Card>
    </div>
  );
}
