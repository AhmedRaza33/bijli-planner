"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { Checkbox, Field, NumberInput, Select, TextInput } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Footnote } from "@/components/ui/page";
import { api } from "@/lib/api/client";
import type { BillCheck, Meta } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { billChecks, missingForMode, type BillValues, type Check, type ImportMode } from "@/lib/domain/bill-reading/checks";
import { DISCO_CODES } from "@/lib/domain/bill-reading/read";
import { CHECK_BELOW, type BillReading, type MonthYear } from "@/lib/domain/bill-reading/types";
import { valuesFrom } from "@/lib/domain/bill-reading/values";
import { MONTHS, MONTHS_SHORT, num, rs } from "@/lib/domain/format";
import { isTou } from "@/lib/domain/household";

type ValueKey = Exclude<keyof BillValues, "charges" | "history">;
type Status = "read" | "check" | "calculated" | "missing" | "edited";

interface Def {
  key: ValueKey;
  label: string;
  kind: "number" | "money" | "text" | "company" | "month" | "date";
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Only shown for time-of-use connections, unless the bill had it. */
  tou?: boolean;
  help?: string;
}

const GROUPS: { title: string; defs: Def[] }[] = [
  {
    title: "Connection",
    defs: [
      { key: "disco", label: "Electricity company", kind: "company" },
      { key: "sanctionedLoad", label: "Sanctioned load", kind: "number", suffix: "kW", min: 0.1, max: 1000, step: 0.1 },
      { key: "tariff", label: "Tariff", kind: "text" },
      { key: "reference", label: "Reference number", kind: "text", help: "Only shown here, to check it's your bill. It isn't saved." },
      { key: "consumerId", label: "Consumer ID", kind: "text", help: "Not saved either." },
    ],
  },
  {
    title: "This bill",
    defs: [
      { key: "billMonth", label: "Bill month", kind: "month" },
      { key: "dueDate", label: "Due date", kind: "date" },
      { key: "units", label: "Units", kind: "number", suffix: "units", min: 0, max: 100000 },
      { key: "peakUnits", label: "Peak units", kind: "number", suffix: "units", min: 0, max: 100000, tou: true },
      { key: "offpeakUnits", label: "Off-peak units", kind: "number", suffix: "units", min: 0, max: 100000, tou: true },
      { key: "exportUnits", label: "Units exported", kind: "number", suffix: "units", min: 0, max: 100000 },
      { key: "previousReading", label: "Previous reading", kind: "number", min: 0 },
      { key: "presentReading", label: "Present reading", kind: "number", min: 0 },
      { key: "multiplier", label: "Multiplying factor (MF)", kind: "number", min: 0.01, step: 0.01 },
      { key: "mdi", label: "Maximum demand (MDI)", kind: "number", suffix: "kW", min: 0, step: 0.01, tou: true },
      { key: "monthlyAverage", label: "Monthly average", kind: "number", suffix: "units", min: 0 },
    ],
  },
  {
    title: "Charges",
    defs: [
      { key: "variableCharges", label: "Variable charges", kind: "money", help: "The energy cost of the units, before adjustments and taxes." },
      { key: "fixedCharges", label: "Fixed charges", kind: "money" },
      { key: "payable", label: "Payable within the due date", kind: "money" },
    ],
  },
];

const STATUS: Record<Status, { label: string; dot: string; text: string }> = {
  read: { label: "Read", dot: "bg-good-mark", text: "text-ink-2" },
  check: { label: "Check this", dot: "bg-warn-mark", text: "font-medium text-warn-ink" },
  calculated: { label: "Worked out", dot: "bg-accent", text: "text-ink-2" },
  missing: { label: "Not found", dot: "border border-rule-strong bg-transparent", text: "text-ink-3" },
  edited: { label: "Edited", dot: "bg-sun", text: "text-ink-2" },
};

function Tag({ status }: { status: Status }) {
  const s = STATUS[status];
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1.5 text-xs", s.text)}>
      <span aria-hidden className={cx("h-2 w-2 rounded-full", s.dot)} />
      {s.label}
    </span>
  );
}

const plain = (x: string) => x.replace(/[\s,]/g, "").toUpperCase();

function shown(value: BillValues[ValueKey]): string {
  if (value == null) return "";
  if (typeof value === "object") return `${MONTHS_SHORT[(value as MonthYear).month - 1]} ${(value as MonthYear).year}`;
  return String(value);
}

const monthValue = (m: MonthYear | null) => (m ? `${m.year}-${String(m.month).padStart(2, "0")}` : "");
function parseMonthInput(text: string): MonthYear | null {
  const m = /^(\d{4})-(\d{1,2})$/.exec(text.trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return { year: Number(m[1]), month: Number(m[2]) };
}

// --- the planner's own estimate, as a check -------------------------------------------------------

const NOT_THIS_MONTH = new Set(["arrears", "installment", "deferred", "late_surcharge"]);

function EstimateCheck({ values }: { values: BillValues }) {
  const tou = values.sanctionedLoad != null && isTou(values.sanctionedLoad);
  const body = useMemo(() => {
    const v = values;
    if (!v.disco || v.sanctionedLoad == null || v.units == null || !v.billMonth || v.payable == null) return null;
    if (v.billMonth.year < 2026 || (tou && v.peakUnits == null) || (v.exportUnits ?? 0) > 0) return null;
    return {
      utility: v.disco,
      consumer_class: "auto",
      sanctioned_load_kw: v.sanctionedLoad,
      phase: 1,
      units: v.units,
      peak_units: tou ? v.peakUnits : null,
      export_units: 0,
      export_mode: "none",
      year: v.billMonth.year,
      month: v.billMonth.month,
      filer: !v.charges.some((c) => c.key === "income_tax" && c.amount > 0),
    };
  }, [values, tou]);
  const key = body ? JSON.stringify(body) : "";
  const [result, setResult] = useState<{ key: string; check: BillCheck | null; failed: boolean } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.billCheck(JSON.parse(key) as Record<string, unknown>, controller.signal).then(
        (check) => setResult({ key, check, failed: false }),
        () => !controller.signal.aborted && setResult({ key, check: null, failed: true }),
      );
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  if (!body) {
    if (values.billMonth && values.billMonth.year < 2026) return <CheckLine status="info" text="The planner's rates start in 2026, so this bill can't be compared with an estimate." />;
    return null;
  }
  if (!result || result.key !== key) {
    return (
      <li className="flex items-start gap-2.5 text-sm leading-5 text-ink-2">
        <Spinner size={16} className="mt-0.5" />
        Working out the planner&apos;s estimate for these units…
      </li>
    );
  }
  if (result.failed || !result.check) return <CheckLine status="info" text="The planner's estimate couldn't be worked out just now, so the amount isn't compared." />;

  const estimate = result.check.bill.payable;
  const extra = values.charges.filter((c) => NOT_THIS_MONTH.has(c.key)).reduce((sum, c) => sum + c.amount, 0);
  const billed = (values.payable ?? 0) - extra;
  const gap = billed - estimate;
  const share = Math.abs(gap) / Math.max(1, estimate);
  const what = `The planner works out ${rs(estimate)} for ${num(values.units, 0)} units at the rates of ${result.check.tariff.source_ref}; the bill says ${rs(billed)}${extra ? ", leaving out arrears and instalments" : ""}.`;
  if (Math.abs(gap) <= Math.max(100, estimate * 0.03)) return <CheckLine status="ok" text={`${what} They agree.`} />;
  if (share <= 0.35) return <CheckLine status="info" text={`${what} Fuel adjustments and other charges that change month to month explain a difference like this.`} />;
  return <CheckLine status="warn" text={`${what} That's too far apart: check the units, the sanctioned load and the amount payable.`} />;
}

function CheckLine({ status, text }: Pick<Check, "status" | "text">) {
  const icon = status === "ok" ? "good" : status === "warn" ? "warning" : "info";
  const color = status === "ok" ? "text-good" : status === "warn" ? "text-warn-ink" : "text-ink-3";
  return (
    <li className="flex items-start gap-2.5 text-sm leading-5 text-ink-2">
      <Icon name={icon} size={16} className={cx("mt-0.5 shrink-0", color)} />
      <span>{text}</span>
    </li>
  );
}

// --- the review -----------------------------------------------------------------------------------

export interface ReviewProps {
  mode: ImportMode;
  reading: BillReading;
  method: "text" | "ocr" | "manual";
  fileName: string | null;
  meta: Meta | null;
  /** What confirming would change, in words. */
  preview: (values: BillValues) => { changes: string[]; notes: string[] };
  confirmLabel: string;
  onConfirm: (values: BillValues) => Promise<void>;
  onRestart: () => void;
}

export function Review({ mode, reading, method, fileName, meta, preview, confirmLabel, onConfirm, onRestart }: ReviewProps) {
  const [values, setValues] = useState<BillValues>(() => valuesFrom(reading));
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof BillValues>(key: K, value: BillValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setEdited((e) => new Set(e).add(key));
  };

  // Values worked out from others follow them, until they're edited themselves.
  const derivedAverage = reading.monthlyAverage.source === "calculated" && !edited.has("monthlyAverage");
  const live: BillValues = useMemo(() => {
    const unitRate = values.variableCharges != null && values.units ? Math.round((values.variableCharges / values.units) * 100) / 100 : null;
    const monthlyAverage = derivedAverage ? (values.history.length >= 3 ? Math.round(values.history.reduce((s, h) => s + h.units, 0) / values.history.length) : null) : values.monthlyAverage;
    return { ...values, unitRate, monthlyAverage };
  }, [values, derivedAverage]);

  const status = (key: ValueKey): Status => {
    if (edited.has(key)) return "edited";
    const f = reading[key];
    if (f.source === "missing") return "missing";
    if (f.source === "calculated") return "calculated";
    return f.confidence < CHECK_BELOW ? "check" : "read";
  };

  const tou = live.sanctionedLoad != null && isTou(live.sanctionedLoad);
  const visible = (d: Def) => !d.tou || tou || reading[d.key].source !== "missing";
  const defs = GROUPS.flatMap((g) => g.defs).filter(visible);
  const counts = defs.reduce<Record<Status, number>>((c, d) => ({ ...c, [status(d.key)]: c[status(d.key)] + 1 }), { read: 0, check: 0, calculated: 0, missing: 0, edited: 0 });
  const flagged = defs.filter((d) => status(d.key) === "check" && live[d.key] != null);
  // A quick check uses only this month, so the past months on the bill aren't checked or shown.
  const checks = billChecks(live).filter((c) => mode !== "quick-bill" || !c.key.startsWith("history"));
  const needs = missingForMode(live, mode);
  const { changes, notes } = preview(live);
  const companies = meta?.utilities.map((u) => ({ value: u.code, label: u.name })) ?? DISCO_CODES.map((c) => ({ value: c, label: c }));

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm(live);
    } finally {
      setBusy(false);
    }
  };

  const control = (d: Def): ReactNode => {
    const flag = status(d.key) === "check";
    const ring = flag ? "rounded-md ring-2 ring-warn-mark/70" : undefined;
    switch (d.kind) {
      case "company":
        return (
          <Select
            value={live.disco ?? ""}
            onChange={(code) => set("disco", code || null)}
            options={[{ value: "", label: "Choose the company" }, ...companies]}
            className={ring}
            label={d.label}
          />
        );
      case "text":
        return <TextInput aria-label={d.label} value={(live[d.key] as string | null) ?? ""} onChange={(e) => set(d.key, (e.target.value.trim() || null) as never)} className={cx(flag && "ring-2 ring-warn-mark/70")} autoComplete="off" spellCheck={false} />;
      case "date":
        return <TextInput type="date" aria-label={d.label} value={live.dueDate ?? ""} onChange={(e) => set("dueDate", e.target.value || null)} className={cx(flag && "ring-2 ring-warn-mark/70")} />;
      case "month":
        return <TextInput type="month" aria-label={d.label} placeholder="YYYY-MM" value={monthValue(live.billMonth)} onChange={(e) => set("billMonth", parseMonthInput(e.target.value))} className={cx(flag && "ring-2 ring-warn-mark/70")} />;
      default:
        if (d.key === "monthlyAverage" && derivedAverage) {
          return <p className="flex h-11 items-center rounded-md bg-sunken px-3 text-[0.9375rem] tabular-nums text-ink-2">{live.monthlyAverage != null ? `${num(live.monthlyAverage, 0)} units` : "–"}</p>;
        }
        return (
          <NumberInput
            value={live[d.key] as number | null}
            onChange={(n) => set(d.key, n as never)}
            allowEmpty
            min={d.kind === "money" ? undefined : d.min}
            max={d.max}
            step={d.step}
            suffix={d.suffix}
            className={ring}
            label={d.label}
          />
        );
    }
  };

  const note = (d: Def): ReactNode => {
    const f = reading[d.key];
    const parts: ReactNode[] = [];
    if (status(d.key) !== "edited") {
      if (f.source === "extracted" && f.raw && plain(f.raw) !== plain(shown(f.value))) parts.push(`Read as “${f.raw}”.`);
      if (f.note) parts.push(f.note);
    }
    if (d.key === "monthlyAverage" && derivedAverage) parts.push("Worked out from the months below.");
    if (!parts.length && d.help) parts.push(d.help);
    return parts.length ? parts.join(" ") : undefined;
  };

  return (
    // Laid out by the width it is given, not the screen's: it sits full width on the start page
    // and in a narrower column in Settings and the quick bill check.
    <div className="grid grid-cols-1 gap-8 @4xl/import:grid-cols-[minmax(0,1fr)_19rem] @4xl/import:gap-10">
      <div className="@container/fields min-w-0 space-y-8">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 rounded-md bg-surface-2 px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-2 font-medium">
              <Icon name="file" size={16} className="shrink-0 text-ink-3" />
              <span className="truncate">{fileName ?? "Filled in by hand"}</span>
            </p>
            <p className="text-sm text-ink-2">
              {method === "text" && "Read from the PDF's own text."}
              {method === "ocr" && "Read with text recognition from an image. Check the numbers against the bill."}
              {method === "manual" && "Nothing was read from the file. Fill in what you can."}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={onRestart}>
            <Icon name="refresh" size={16} />
            Use another file
          </Button>
        </div>

        <p className="flex flex-wrap gap-x-5 gap-y-2" aria-label="How each field was filled in">
          {(Object.keys(STATUS) as Status[])
            .filter((s) => counts[s] > 0)
            .map((s) => (
              <span key={s} className="inline-flex items-center gap-2 text-sm">
                <Tag status={s} />
                <span className="tabular-nums text-ink-3">{counts[s]}</span>
              </span>
            ))}
        </p>

        {GROUPS.map((g) => (
          <fieldset key={g.title} className="space-y-4">
            <legend className="eyebrow">{g.title}</legend>
            <div className="grid grid-cols-1 gap-x-5 gap-y-5 @md/fields:grid-cols-2">
              {g.defs.filter(visible).map((d) => (
                <Field
                  key={d.key}
                  label={
                    <span className="flex items-baseline justify-between gap-3">
                      <span>
                        {d.label}
                        {d.kind === "money" && <span className="ml-1.5 font-normal text-ink-3">Rs</span>}
                      </span>
                      <Tag status={status(d.key)} />
                    </span>
                  }
                  help={note(d)}
                >
                  {control(d)}
                </Field>
              ))}
            </div>
            {g.title === "Charges" && (
              <>
                {live.unitRate != null && (
                  <p className="flex items-center gap-2 text-sm text-ink-2">
                    <Tag status="calculated" />
                    {rs(live.unitRate, 2)} a unit on average: variable charges divided by units. Slabs and peak hours price units differently.
                  </p>
                )}
                <Charges values={live} set={set} usedForHome={mode !== "quick-bill"} />
              </>
            )}
          </fieldset>
        ))}

        {mode !== "quick-bill" && <History values={live} set={set} />}
      </div>

      <aside className="min-w-0 @4xl/import:sticky @4xl/import:top-24 @4xl/import:self-start">
        <div className="space-y-6 rounded-lg border border-rule bg-surface p-5">
          <div className="space-y-3">
            <h3 className="eyebrow">Checks</h3>
            <ul className="space-y-2.5">
              {checks.map((c) => (
                <CheckLine key={c.key} status={c.status} text={c.text} />
              ))}
              <EstimateCheck values={live} />
              {checks.length === 0 && !live.units && <CheckLine status="info" text="Checks appear once there are units and readings to compare." />}
            </ul>
          </div>

          <div className="space-y-3 border-t border-rule pt-5">
            <h3 className="eyebrow">{mode === "quick-bill" ? "What this fills in" : "What this changes"}</h3>
            {changes.length ? (
              <ul className="space-y-1.5 text-sm leading-5">
                {changes.map((c) => (
                  <li key={c} className="flex gap-2">
                    <Icon name="check" size={16} className="mt-0.5 shrink-0 text-ink-3" />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">Nothing yet.</p>
            )}
            {notes.map((n) => (
              <p key={n} className="text-[0.8125rem] leading-5 text-ink-3">
                {n}
              </p>
            ))}
          </div>

          <div className="space-y-4 border-t border-rule pt-5">
            {needs.length > 0 && (
              <p className="flex gap-2 text-sm leading-5 text-warn-ink" role="status">
                <Icon name="warning" size={16} className="mt-0.5 shrink-0" />
                <span>Still needed: {needs.join(", ")}.</span>
              </p>
            )}
            {flagged.length > 0 && (
              <Checkbox
                checked={checked}
                onChange={setChecked}
                label={
                  <span className="leading-5">
                    I&apos;ve checked {flagged.length === 1 ? "the value" : `the ${flagged.length} values`} marked Check this: {flagged.map((d) => d.label.toLowerCase()).join(", ")}.
                  </span>
                }
                className="items-start"
              />
            )}
            <Button variant="primary" full onClick={confirm} busy={busy} disabled={needs.length > 0 || (flagged.length > 0 && !checked)}>
              {confirmLabel}
            </Button>
            <Footnote>Nothing changes until you confirm. Every value can be changed again later.</Footnote>
          </div>
        </div>
      </aside>
    </div>
  );
}

function Charges({ values, set, usedForHome }: { values: BillValues; set: <K extends keyof BillValues>(key: K, value: BillValues[K]) => void; usedForHome: boolean }) {
  if (!values.charges.length) return null;
  const update = (i: number, amount: number | null) => {
    if (amount == null) return;
    set(
      "charges",
      values.charges.map((c, k) => (k === i ? { ...c, amount } : c)),
    );
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Other lines on the bill</p>
      <ul className="divide-y divide-rule border-y border-rule">
        {values.charges.map((c, i) => (
          <li key={c.key} className="grid grid-cols-[minmax(0,1fr)_8.5rem_auto] items-center gap-3 py-2">
            <span className="min-w-0 text-[0.9375rem]">{c.label}</span>
            <NumberInput value={c.amount} onChange={(n) => update(i, n)} label={`${c.label}, rupees`} />
            <button
              type="button"
              onClick={() =>
                set(
                  "charges",
                  values.charges.filter((_, k) => k !== i),
                )
              }
              className="flex h-9 w-9 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-sunken hover:text-bad"
              aria-label={`Remove ${c.label}`}
            >
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-[0.8125rem] leading-5 text-ink-3">
        {usedForHome
          ? "Shown so you can check them against the bill. Of these, only the TV fee is used, as your monthly TV fee."
          : "Shown so you can check them against the bill. The check works every charge out from the tariff, so none of these is used."}
      </p>
    </div>
  );
}

function History({ values, set }: { values: BillValues; set: <K extends keyof BillValues>(key: K, value: BillValues[K]) => void }) {
  const rows = values.history;
  const update = (i: number, change: Partial<BillValues["history"][number]>) =>
    set(
      "history",
      rows.map((r, k) => (k === i ? { ...r, ...change } : r)),
    );
  return (
    <fieldset className="space-y-4">
      <legend className="eyebrow">Past months on the bill</legend>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-3">The bill&apos;s table of past months wasn&apos;t found. You can add past months on the past-bills step.</p>
      ) : (
        <>
          <div className="hidden grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1fr)_2.25rem] gap-3 text-xs font-medium uppercase tracking-wide text-ink-3 @md/fields:grid">
            <span>Month</span>
            <span>Units</span>
            <span>Bill, Rs</span>
            <span className="sr-only">Remove</span>
          </div>
          <ul className="space-y-3 @md/fields:space-y-2">
            {rows.map((r, i) => {
              const name = `${MONTHS[r.month - 1]} ${r.year}`;
              return (
                <li key={`${i}-${r.year}-${r.month}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] items-center gap-2 @md/fields:grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1fr)_2.25rem] @md/fields:gap-3">
                  <TextInput
                    type="month"
                    aria-label={`Month of row ${i + 1}`}
                    value={monthValue(r)}
                    onChange={(e) => {
                      const m = parseMonthInput(e.target.value);
                      if (m) update(i, m);
                    }}
                    className="col-span-2 @md/fields:col-span-1"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      set(
                        "history",
                        rows.filter((_, k) => k !== i),
                      )
                    }
                    className="flex h-9 w-9 items-center justify-center justify-self-end rounded-md text-ink-3 transition-colors hover:bg-sunken hover:text-bad @md/fields:order-last"
                    aria-label={`Remove ${name}`}
                  >
                    <Icon name="x" size={16} />
                  </button>
                  <NumberInput value={r.units} onChange={(n) => n != null && update(i, { units: n })} min={0} max={100000} suffix="units" label={`Units, ${name}`} />
                  <NumberInput value={r.amount} onChange={(n) => update(i, { amount: n })} allowEmpty min={0} label={`Bill, ${name}, rupees`} />
                </li>
              );
            })}
          </ul>
          <p className="text-[0.8125rem] leading-5 text-ink-3">These become your past bills (the latest 12 months), so the planner can match your appliances to what you really use.</p>
        </>
      )}
    </fieldset>
  );
}
