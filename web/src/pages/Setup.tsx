import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { api, type Match } from "../api";
import { Card, ErrorBox, Field, HourSelect, Icon, Loading, Notice, NumberInput, Segmented, Select, Stepper, Toggle } from "../components/ui";
import { MONTHS, applianceFrom, fixed, isAc, monthlyUnits, num } from "../lib";
import { useApp } from "../state";
import type { Appliance, BillRecord, Calibration, Household, Role, RunMode, StorageSystem } from "../types";

// --- frame -------------------------------------------------------------------------------------

function WizardFrame({
  step,
  title,
  intro,
  back,
  nextLabel = "Next",
  onNext,
  busy = false,
  children,
}: {
  step: number;
  title: string;
  intro?: ReactNode;
  back: string;
  nextLabel?: string;
  onNext: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="stack">
      <div className="page-head">
        <div className="steps" aria-hidden>
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className={i <= step ? "on" : ""} />
          ))}
        </div>
        <p className="muted small">Step {step} of 5</p>
        <h1>{title}</h1>
        {intro && <p className="muted">{intro}</p>}
      </div>
      {children}
      <div className="wizard-nav">
        <Link className="btn" to={back}>
          Back
        </Link>
        <button className="btn primary" onClick={onNext} disabled={busy}>
          {busy ? "Checking…" : nextLabel}
        </button>
      </div>
    </div>
  );
}

function useHome(): [Household | null, (change: Partial<Household>) => void] {
  const { household, updateHousehold } = useApp();
  return [household, (change) => updateHousehold((h) => ({ ...h, ...change }))];
}

// --- step 2: connection ------------------------------------------------------------------------

const CLASS_HELP: Record<string, string> = {
  auto: "Automatic",
  lifeline: "Lifeline (up to 100 units)",
  protected: "Protected (200 units or less)",
  unprotected: "Unprotected",
  prepaid: "Prepaid meter",
};

export function Connection() {
  const { meta } = useApp();
  const [home, set] = useHome();
  const navigate = useNavigate();
  if (!home) return <Navigate to="/" replace />;
  const utilities = meta?.utilities ?? [];
  return (
    <WizardFrame step={2} title="Your connection" intro="It's all on your electricity bill." back="/start" onNext={() => navigate("/setup/solar")}>
      <Card>
        <div className="grid-2">
          <Field label="Name for this home">
            <input className="input" value={home.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="City" hint="for the solar and weather data">
            <Select
              value={home.city}
              onChange={(city) => {
                const utility = meta?.locations.find((l) => l.name === city)?.default_utility;
                set({ city, ...(utility ? { utility } : {}) });
              }}
              options={(meta?.cities ?? [home.city]).map((c) => ({ value: c, label: c }))}
            />
          </Field>
          <Field label="Electricity company">
            <Select value={home.utility} onChange={(utility) => set({ utility })} options={utilities.map((u) => ({ value: u.code, label: u.name }))} />
          </Field>
          <Field label="Sanctioned load" hint="“Sanctioned Load” on the bill">
            <NumberInput value={home.sanctioned_load_kw} onChange={(v) => v != null && set({ sanctioned_load_kw: v })} min={0.1} max={1000} step={0.5} suffix="kW" />
          </Field>
          <Field label="Phase">
            <Segmented
              label="Phase"
              value={home.phase}
              onChange={(phase) => set({ phase })}
              options={[
                { value: 1, label: "Single phase" },
                { value: 3, label: "Three phase" },
              ]}
            />
          </Field>
          <Field label="Tariff category" hint="automatic: from your load and last six bills">
            <Select value={home.consumer_class} onChange={(consumer_class) => set({ consumer_class })} options={(meta?.class_choices ?? ["auto"]).map((c) => ({ value: c, label: CLASS_HELP[c] ?? c }))} />
          </Field>
        </div>
        {home.sanctioned_load_kw >= 5 && (
          <p className="footnote">With 5 kW or more, homes are billed on a time-of-use meter: peak hours cost more, so the plan moves what it can out of them.</p>
        )}
        <div style={{ marginTop: 8 }}>
          <Toggle checked={home.filer} onChange={(filer) => set({ filer })} label="Income-tax filer" hint="On the Active Taxpayer List. Non-filers pay extra tax on bills above Rs 25,000." />
        </div>
        <details className="why">
          <summary>More: adjustments and limits</summary>
          <div className="grid-2" style={{ marginTop: 8 }}>
            <Field label="Fuel charges adjustment" hint="leave empty for the published one">
              <NumberInput value={home.fca_rs_per_kwh} onChange={(fca_rs_per_kwh) => set({ fca_rs_per_kwh })} allowEmpty min={-20} max={20} step={0.01} suffix="Rs/unit" />
            </Field>
            <Field label="Electricity duty" hint="leave empty for your province's">
              <NumberInput value={home.electricity_duty_pct} onChange={(electricity_duty_pct) => set({ electricity_duty_pct })} allowEmpty min={0} max={10} step={0.5} suffix="%" />
            </Field>
            <Field label="TV fee on the bill">
              <NumberInput value={home.ptv_fee_rs} onChange={(v) => set({ ptv_fee_rs: v ?? 0 })} min={0} max={1000} suffix="Rs" />
            </Field>
            <Field label="Most the house may draw at once" hint="optional">
              <NumberInput value={home.import_limit_kw} onChange={(import_limit_kw) => set({ import_limit_kw })} allowEmpty min={0.5} max={1000} step={0.5} suffix="kW" />
            </Field>
          </div>
        </details>
      </Card>
    </WizardFrame>
  );
}

// --- step 3: solar and backup ------------------------------------------------------------------

function newStorage(setup: "ups" | "hybrid"): StorageSystem {
  return {
    setup,
    chemistry: setup === "ups" ? "lead_acid" : "lithium",
    capacity_kwh: setup === "ups" ? 2.4 : 5,
    usable_fraction: null,
    round_trip_eff: null,
    inverter_eff: null,
    max_charge_kw: null,
    max_discharge_kw: null,
    idle_w: 40,
    reserve_kwh: 0,
    price_rs: null,
    cycle_life: null,
    grid_charging_allowed: true,
  };
}

export function SolarBackup() {
  const { meta } = useApp();
  const [home, set] = useHome();
  const navigate = useNavigate();
  if (!home) return <Navigate to="/" replace />;
  const s = home.storage;
  const setStorage = (change: Partial<StorageSystem>) => s && set({ storage: { ...s, ...change } });
  const chem = s ? meta?.chemistry[s.chemistry] : undefined;
  const backed = home.appliances.filter((a) => a.on_backup).length;
  return (
    <WizardFrame step={3} title="Solar and backup" intro="Skip what you don't have." back="/setup/connection" onNext={() => navigate("/setup/appliances")}>
      <Card title="Solar panels" subtitle="Total panel size, from the installer's quote or the inverter screen.">
        <div className="grid-2">
          <Field label="Panel size" hint="0 if none">
            <NumberInput value={home.pv_kwp} onChange={(v) => set({ pv_kwp: v ?? 0 })} min={0} max={100} step={0.5} suffix="kWp" />
          </Field>
          {home.pv_kwp > 0 && (
            <Field label="Extra losses" hint="shade, dust, old panels">
              <NumberInput value={home.extra_loss_pct} onChange={(v) => set({ extra_loss_pct: v ?? 0 })} min={0} max={90} suffix="%" />
            </Field>
          )}
        </div>
        {home.pv_kwp > 0 && (
          <div className="stack-sm" style={{ marginTop: 12 }}>
            <span className="field">
              <span>Selling spare solar to the grid</span>
            </span>
            <Segmented
              label="Export agreement"
              value={home.export_mode}
              onChange={(export_mode) => set({ export_mode })}
              options={[
                { value: "none", label: "No agreement" },
                { value: "net_billing", label: "Net billing" },
                { value: "net_metering", label: "Net metering" },
              ]}
            />
            <p className="footnote">
              Net billing pays the national average purchase price for exported units; older net-metering agreements credit them at the off-peak rate.
              Without an agreement, solar the house can't use at once is wasted.
            </p>
          </div>
        )}
      </Card>

      <Card title="Backup" subtitle="A UPS charges from the grid and runs in load-shedding. A hybrid inverter also stores spare solar.">
        <Segmented
          label="Backup"
          value={s ? s.setup : "none"}
          onChange={(v) => set({ storage: v === "none" ? null : s ? { ...s, setup: v as "ups" | "hybrid" } : newStorage(v as "ups" | "hybrid"), ...(v === "none" ? { appliances: home.appliances.map((a) => ({ ...a, on_backup: false })) } : {}) })}
          options={[
            { value: "none", label: "None" },
            { value: "ups", label: "UPS" },
            { value: "hybrid", label: "Hybrid inverter" },
          ]}
        />
        {s && (
          <div className="stack" style={{ marginTop: 12 }}>
            <div className="grid-2">
              <Field label="Battery type">
                <Segmented
                  label="Battery type"
                  value={s.chemistry}
                  onChange={(chemistry) => setStorage({ chemistry })}
                  options={[
                    { value: "lead_acid", label: "Lead-acid" },
                    { value: "lithium", label: "Lithium (LiFePO4)" },
                  ]}
                />
              </Field>
              <Field label="Battery size" hint="volts × amp-hours ÷ 1000, e.g. 2 × 12 V × 100 Ah = 2.4 kWh">
                <NumberInput value={s.capacity_kwh} onChange={(v) => v != null && setStorage({ capacity_kwh: v })} min={0.1} max={200} step={0.1} suffix="kWh" />
              </Field>
              <Field label="Always keep in reserve" hint="for surprise load-shedding">
                <NumberInput value={s.reserve_kwh} onChange={(v) => setStorage({ reserve_kwh: v ?? 0 })} min={0} max={200} step={0.1} suffix="kWh" />
              </Field>
              <Field label="Battery price" hint="optional: counts wear, and payback in What-if">
                <NumberInput value={s.price_rs} onChange={(price_rs) => setStorage({ price_rs })} allowEmpty min={0} max={10_000_000} step={1000} suffix="Rs" />
              </Field>
            </div>
            {s.setup === "hybrid" && (
              <Toggle checked={s.grid_charging_allowed} onChange={(grid_charging_allowed) => setStorage({ grid_charging_allowed })} label="Allow charging from the grid" hint="If off, the battery charges only from solar." />
            )}
            <details className="why">
              <summary>Battery details (defaults shown)</summary>
              <div className="grid-2" style={{ marginTop: 8 }}>
                <Field label="Usable share" hint={chem ? `default ${chem.usable * 100}%` : undefined}>
                  <NumberInput value={s.usable_fraction} onChange={(usable_fraction) => setStorage({ usable_fraction })} allowEmpty min={0.05} max={1} step={0.05} placeholder={chem ? String(chem.usable) : ""} />
                </Field>
                <Field label="Round-trip efficiency" hint={chem ? `default ${chem.round_trip * 100}%` : undefined}>
                  <NumberInput value={s.round_trip_eff} onChange={(round_trip_eff) => setStorage({ round_trip_eff })} allowEmpty min={0.3} max={1} step={0.01} placeholder={chem ? String(chem.round_trip) : ""} />
                </Field>
                <Field label="Inverter efficiency" hint={s.setup === "ups" ? "default 88%" : "default 93%"}>
                  <NumberInput value={s.inverter_eff} onChange={(inverter_eff) => setStorage({ inverter_eff })} allowEmpty min={0.3} max={1} step={0.01} />
                </Field>
                <Field label="Cycle life" hint={chem ? `default ${chem.cycles.toLocaleString()}` : undefined}>
                  <NumberInput value={s.cycle_life} onChange={(cycle_life) => setStorage({ cycle_life })} allowEmpty min={1} max={20000} step={100} />
                </Field>
                <Field label="Fastest charging" hint="from the inverter manual">
                  <NumberInput value={s.max_charge_kw} onChange={(max_charge_kw) => setStorage({ max_charge_kw })} allowEmpty min={0.05} max={100} step={0.1} suffix="kW" />
                </Field>
                <Field label="Fastest discharging">
                  <NumberInput value={s.max_discharge_kw} onChange={(max_discharge_kw) => setStorage({ max_discharge_kw })} allowEmpty min={0.05} max={100} step={0.1} suffix="kW" />
                </Field>
                <Field label="Inverter's own use when idle">
                  <NumberInput value={s.idle_w} onChange={(v) => setStorage({ idle_w: v ?? 0 })} min={0} max={500} suffix="W" />
                </Field>
              </div>
            </details>
            <p className="footnote">
              {backed > 0 ? `${backed} appliance${backed > 1 ? "s are" : " is"} on the backed-up circuit.` : "Mark which appliances run on the backup in the next step."}
            </p>
          </div>
        )}
      </Card>

      <Card
        title="Load-shedding"
        subtitle="Hours when the grid is usually off. Leave empty if you don't have load-shedding."
        actions={
          <button className="btn small" onClick={() => set({ outages: [...home.outages, { start_hour: 20, end_hour: 21, days_per_week: 7 }] })}>
            Add hours
          </button>
        }
      >
        {home.outages.length === 0 && <p className="muted">No load-shedding entered.</p>}
        <div className="stack-sm">
          {home.outages.map((w, i) => {
            const update = (change: Partial<typeof w>) => set({ outages: home.outages.map((o, j) => (j === i ? { ...o, ...change } : o)) });
            return (
              <div key={i} className="grid-4" style={{ alignItems: "end" }}>
                <Field label="From">
                  <HourSelect value={w.start_hour} onChange={(start_hour) => update({ start_hour })} />
                </Field>
                <Field label="Until">
                  <HourSelect value={w.end_hour} onChange={(end_hour) => update({ end_hour })} allow24 />
                </Field>
                <Field label="Days a week">
                  <NumberInput value={w.days_per_week} onChange={(v) => v != null && update({ days_per_week: v })} min={0} max={7} step={1} />
                </Field>
                <button className="btn danger" onClick={() => set({ outages: home.outages.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      </Card>
    </WizardFrame>
  );
}

// --- step 4: appliances ------------------------------------------------------------------------

const ROLE_LABEL: Record<Role, string> = { essential: "Essential", flexible: "Flexible", comfort: "Comfort" };
const ROLE_HELP: Record<Role, string> = {
  essential: "Runs exactly when you said.",
  flexible: "Can move within the hours you allow.",
  comfort: "Cooling or heating; can pre-cool, never warmer than usual.",
};
const RUN_LABEL: Record<RunMode, string> = { fixed: "Usual time", pausable: "In pieces", one_go: "In one go" };
const RUN_HELP: Record<RunMode, string> = {
  fixed: "Runs at its usual time.",
  pausable: "Can stop and restart, like a water motor.",
  one_go: "Once started, runs to the end, like a washing machine.",
};

function ApplianceCard({ appliance, onChange, onRemove, hasBackup }: { appliance: Appliance; onChange: (a: Appliance) => void; onRemove: () => void; hasBackup: boolean }) {
  const { meta } = useApp();
  const type = meta?.appliances.find((t) => t.id === appliance.type_id);
  const set = (change: Partial<Appliance>) => onChange({ ...appliance, ...change });
  const movable = appliance.role !== "essential" && appliance.run !== "fixed";
  return (
    <div className="appliance">
      <div className="appliance-head">
        <input className="input name" value={appliance.name} onChange={(e) => set({ name: e.target.value })} aria-label="Appliance name" />
        <Stepper value={appliance.quantity} onChange={(quantity) => set({ quantity })} min={0} label={`${appliance.name}, how many`} />
        <button className="btn small ghost danger" onClick={onRemove} aria-label={`Remove ${appliance.name}`}>
          <Icon name="trash" size={18} />
        </button>
      </div>
      <div className="grid-4" style={{ marginTop: 10 }}>
        <Field label="Power" hint={type ? `usual ${type.power_min_w}–${type.power_max_w} W` : undefined}>
          <NumberInput value={appliance.power_w} onChange={(v) => v != null && set({ power_w: v })} min={1} max={20000} suffix="W" />
        </Field>
        <Field label="Hours a day, summer">
          <NumberInput value={appliance.hours_summer} onChange={(v) => v != null && set({ hours_summer: v })} min={0} max={24} step={0.5} suffix="h" />
        </Field>
        <Field label="Hours a day, winter">
          <NumberInput value={appliance.hours_winter} onChange={(v) => v != null && set({ hours_winter: v })} min={0} max={24} step={0.5} suffix="h" />
        </Field>
        <Field label="Days a week">
          <NumberInput value={appliance.days_per_week} onChange={(v) => v != null && set({ days_per_week: v })} min={0} max={7} step={1} />
        </Field>
        <Field label="Kind">
          <Select value={appliance.role} onChange={(role) => set({ role })} options={(["essential", "flexible", "comfort"] as Role[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
          <span className="tiny muted">{ROLE_HELP[appliance.role]}</span>
        </Field>
        <Field label="How it runs">
          <Select value={appliance.run} onChange={(run) => set({ run })} options={(["fixed", "pausable", "one_go"] as RunMode[]).map((r) => ({ value: r, label: RUN_LABEL[r] }))} />
          <span className="tiny muted">{RUN_HELP[appliance.run]}</span>
        </Field>
        <Field label="Usually starts">
          <HourSelect value={appliance.usual_start} onChange={(usual_start) => set({ usual_start })} />
        </Field>
        {movable && (
          <Field label="Allowed between">
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <HourSelect value={appliance.window_start} onChange={(window_start) => set({ window_start })} label="Earliest" />
              <HourSelect value={appliance.window_end} onChange={(window_end) => set({ window_end })} allow24 label="Latest" />
            </div>
          </Field>
        )}
        {appliance.run === "pausable" && (
          <Field label="Shortest run" hint="so it isn't switched on for 5 minutes">
            <NumberInput value={appliance.min_run_minutes} onChange={(v) => set({ min_run_minutes: v ?? 0 })} min={0} max={240} step={5} suffix="min" />
          </Field>
        )}
      </div>
      <div className="row" style={{ marginTop: 4, gap: 16 }}>
        {hasBackup && <Toggle checked={appliance.on_backup} onChange={(on_backup) => set({ on_backup })} label="On the backup" />}
        {isAc(appliance) && appliance.role === "comfort" && (
          <Toggle checked={appliance.precool} onChange={(precool) => set({ precool })} label="Allow pre-cooling" hint="Cool the room a little earlier when power is cheaper or solar; never warmer than usual." />
        )}
      </div>
    </div>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function Appliances() {
  const { meta } = useApp();
  const [home, set] = useHome();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const debounced = useDebounced(query, 250);

  useEffect(() => {
    if (debounced.trim().length < 2) {
      setMatches([]);
      return;
    }
    api.search(debounced).then(setMatches, () => setMatches([]));
  }, [debounced]);

  const totals = useMemo(() => (home ? { summer: monthlyUnits(home.appliances, "summer"), winter: monthlyUnits(home.appliances, "winter") } : null), [home]);
  if (!home || !totals) return <Navigate to="/" replace />;

  const add = (typeId: string) => {
    const type = meta?.appliances.find((t) => t.id === typeId);
    if (!type) return;
    set({ appliances: [...home.appliances, applianceFrom(type, home.appliances)] });
    setQuery("");
  };
  const hasAc = home.appliances.some((a) => isAc(a) && a.quantity > 0);

  const next = async () => {
    setBusy(true);
    try {
      const result = await api.check(home);
      setProblems(result.problems);
      if (result.problems.length === 0) navigate("/setup/bills");
    } catch (error) {
      setProblems([error instanceof Error ? error.message : String(error)]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <WizardFrame step={4} title="Your appliances" intro="Add what you use. Typical power and hours are filled in; change them to match your home." back="/setup/solar" onNext={next} busy={busy}>
      <div className="totalbar" aria-live="polite">
        <strong className="tabular">About {num(totals.summer, 0)} units a month in summer</strong>
        <span className="muted tabular">{num(totals.winter, 0)} in winter</span>
        <span className="muted small">
          {home.appliances.length} appliance{home.appliances.length === 1 ? "" : "s"}, before matching to your bills
        </span>
      </div>

      <Card title="Add an appliance">
        <Field label="Search" hint="in English or Roman Urdu, e.g. “pankha”, “geezer”, “pani ki motor”">
          <div className="input-wrap">
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type an appliance…" />
          </div>
        </Field>
        {matches.length > 0 && (
          <div className="search-results" style={{ marginTop: 8 }}>
            {matches.map((m) => (
              <button key={m.type_id} onClick={() => add(m.type_id)}>
                <span>
                  <strong>{m.name}</strong>
                  {m.how !== "exact" && <span className="muted small"> — matched “{m.matched}”{m.how === "typo" ? " (spelling)" : ""}</span>}
                </span>
                <span className="tag">Add</span>
              </button>
            ))}
          </div>
        )}
        {debounced.trim().length >= 2 && matches.length === 0 && <p className="muted small" style={{ marginTop: 8 }}>Nothing like that in the list. Pick the closest one below and change its power.</p>}
        <div className="row" style={{ marginTop: 12 }}>
          {(meta?.appliances ?? []).map((t) => (
            <button key={t.id} className="chip" onClick={() => add(t.id)}>
              + {t.name}
            </button>
          ))}
        </div>
      </Card>

      {home.appliances.length === 0 ? (
        <Notice>Nothing added yet. Start with what runs every day: fans, lights, the fridge.</Notice>
      ) : (
        <div className="stack-sm">
          {home.appliances.map((a, i) => (
            <ApplianceCard
              key={a.key}
              appliance={a}
              hasBackup={home.storage != null}
              onChange={(changed) => set({ appliances: home.appliances.map((x, j) => (j === i ? changed : x)) })}
              onRemove={() => set({ appliances: home.appliances.filter((_, j) => j !== i) })}
            />
          ))}
        </div>
      )}

      {hasAc && (
        <Card title="Comfort" subtitle="Used when pre-cooling and when suggesting small cut-backs.">
          <div className="grid-3">
            <Field label="Your usual AC setting">
              <NumberInput value={home.ac_set_c} onChange={(v) => v != null && set({ ac_set_c: v })} min={16} max={32} step={0.5} suffix="°C" />
            </Field>
            <Field label="Coolest the room may get">
              <NumberInput value={home.ac_min_c} onChange={(v) => v != null && set({ ac_min_c: v })} min={16} max={32} step={0.5} suffix="°C" />
            </Field>
            <Field label="A comfort point is worth" hint="per month">
              <NumberInput value={home.comfort_point_rs} onChange={(v) => v != null && set({ comfort_point_rs: v })} min={0} max={100000} step={10} suffix="Rs" />
            </Field>
          </div>
        </Card>
      )}

      {problems.length > 0 && (
        <Notice tone="critical" title="Please fix these first:">
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Notice>
      )}
    </WizardFrame>
  );
}

// --- step 5: past bills ------------------------------------------------------------------------

function previousMonth(year: number, month: number): [number, number] {
  return month === 1 ? [year - 1, 12] : [year, month - 1];
}

export function Bills() {
  const [home, set] = useHome();
  const { setSetupDone } = useApp();
  const navigate = useNavigate();
  const [calibration, setCalibration] = useState<Calibration[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!home) return <Navigate to="/" replace />;
  const tou = home.sanctioned_load_kw >= 5;
  const exports = home.export_mode !== "none" && home.pv_kwp > 0;

  const addBill = () => {
    const last = home.bills[home.bills.length - 1];
    const today = new Date();
    const [year, month] = last ? previousMonth(last.year, last.month) : previousMonth(today.getFullYear(), today.getMonth() + 1);
    const bill: BillRecord = { year, month, units: last?.units ?? 200, peak_units: tou ? (last?.peak_units ?? 40) : null, export_units: 0, mdi_kw: null, amount_rs: null };
    set({ bills: [...home.bills, bill] });
  };
  const update = (i: number, change: Partial<BillRecord>) => set({ bills: home.bills.map((b, j) => (j === i ? { ...b, ...change } : b)) });

  const compare = async () => {
    setBusy(true);
    setError(null);
    try {
      setCalibration(await api.calibrate(home));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.check(home);
      if (result.problems.length) {
        setError(new Error(result.problems.join(" ")));
        return;
      }
      setSetupDone(true);
      navigate("/plan");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <WizardFrame
      step={5}
      title="Your past bills"
      intro="Units from your last bills, as many months as you have (a year is best). They tune the appliance estimate to what your meter really recorded, separately for summer and winter."
      back="/setup/appliances"
      nextLabel="See my plan"
      onNext={finish}
      busy={busy}
    >
      <Card
        title="Bills"
        subtitle="Optional, but the plan is much closer to your real bill with them."
        actions={
          <button className="btn small" onClick={addBill}>
            Add a month
          </button>
        }
      >
        {home.bills.length === 0 && <p className="muted">No bills yet. Without them we go by the appliance list alone.</p>}
        <div className="stack-sm">
          {home.bills.map((b, i) => (
            <div key={i} className="bill-row">
              <Field label="Month">
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <Select value={b.month} onChange={(month) => update(i, { month })} options={MONTHS.map((m, k) => ({ value: k + 1, label: m.slice(0, 3) }))} label="Month" />
                  <NumberInput value={b.year} onChange={(v) => v != null && update(i, { year: v })} min={2015} max={2100} label="Year" />
                </div>
              </Field>
              <Field label="Units">
                <NumberInput value={b.units} onChange={(v) => v != null && update(i, { units: v })} min={0} max={100000} suffix="kWh" />
              </Field>
              {tou ? (
                <Field label="Peak units">
                  <NumberInput value={b.peak_units} onChange={(peak_units) => update(i, { peak_units })} allowEmpty min={0} max={100000} suffix="kWh" />
                </Field>
              ) : exports ? (
                <Field label="Units exported">
                  <NumberInput value={b.export_units} onChange={(v) => update(i, { export_units: v ?? 0 })} min={0} max={100000} suffix="kWh" />
                </Field>
              ) : null}
              <button className="btn danger" onClick={() => set({ bills: home.bills.filter((_, j) => j !== i) })} aria-label={`Remove ${MONTHS[b.month - 1]} ${b.year}`}>
                <Icon name="trash" size={18} />
              </button>
            </div>
          ))}
        </div>
        {home.bills.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <button className="btn" onClick={compare} disabled={busy}>
              Compare with my appliances
            </button>
          </div>
        )}
      </Card>

      {busy && !calibration && <Loading text="Comparing…" />}
      {calibration && (
        <Card title="How your bills compare" subtitle="Units a day from your bills against units a day from the appliance list.">
          <div className="stack-sm">
            {calibration.map((c) => (
              <div key={c.season} className="row between">
                <div>
                  <strong>{c.season === "summer" ? "Summer" : "Winter"}</strong>
                  <p className="muted small">{c.message}</p>
                </div>
                <div className="tabular" style={{ textAlign: "right" }}>
                  {c.bill_months.length > 0 ? (
                    <>
                      <div>
                        {fixed(c.billed_per_day, 1)} billed vs {fixed(c.estimated_per_day, 1)} estimated
                      </div>
                      <div className="muted small">{c.applied ? `scaled ×${fixed(c.k, 2)}` : "not scaled"}</div>
                    </>
                  ) : (
                    <span className="muted small">no bills</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
      {Boolean(error) && <ErrorBox error={error} />}
    </WizardFrame>
  );
}
