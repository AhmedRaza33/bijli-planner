"use client";

import { useState } from "react";
import { PairBars } from "@/components/charts/charts";
import { SLOT, usePalette } from "@/components/charts/palette";
import { NeedHome, WhenReady } from "@/components/app/home-guard";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/feedback";
import { Field, NumberInput, Segmented, Select } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icon";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { PageHeader, Stat, StatRow } from "@/components/ui/page";
import { api } from "@/lib/api/client";
import type { WhatIfResult } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { fixed, monthYear, num, rs } from "@/lib/domain/format";
import { hasFixedSpeedAc } from "@/lib/domain/household";
import { WHATIF_BLURB, WHATIF_KINDS, rupeeAxis, whatIfChange, whatIfDefaults, whatIfRows, type WhatIfForms, type WhatIfKind } from "@/lib/domain/requests";
import { useApp } from "@/lib/state/app-state";

const ICONS: Record<WhatIfKind, IconName> = { panels: "sun", battery: "battery", inverter_ac: "snow", tariff: "bill" };

function WhatIfBody() {
  const { household, settings, meta } = useApp();
  const pal = usePalette();
  const [kind, setKind] = useState<WhatIfKind>("panels");
  const [forms, setForms] = useState<WhatIfForms>(whatIfDefaults);
  const [result, setResult] = useState<{ kind: WhatIfKind; data: WhatIfResult } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!household) return <NeedHome what="what a change would save" />;
  const fixedAc = hasFixedSpeedAc(household);
  const tariffs = meta?.tariffs ?? [];
  const set = <K extends keyof WhatIfForms>(key: K, value: WhatIfForms[K]) => setForms((f) => ({ ...f, [key]: value }));

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult({ kind, data: await api.whatIf(household, whatIfChange(kind, forms, tariffs[0]?.id), settings.year, settings.month) });
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const data = result?.data;
  return (
    <div className="space-y-10">
      <PageHeader eyebrow={household.name} title="What if…" intro={`Twelve months from ${monthYear(settings.year, settings.month)}, each planned the best way twice: as your home is now, and with the change.`} />

      <div role="group" aria-label="The change to try" className="grid grid-cols-1 border-y border-rule sm:grid-cols-2 lg:grid-cols-4">
        {WHATIF_KINDS.map((k, i) => {
          const on = kind === k;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => setKind(k)}
              className={cx(
                "group relative flex flex-col gap-2 px-1 py-5 text-left transition-colors sm:px-5",
                i > 0 && "border-t border-rule sm:border-t-0",
                i % 2 === 1 && "sm:border-l",
                i >= 2 && "sm:border-t lg:border-t-0",
                i > 0 && "lg:border-l",
                on ? "bg-surface" : "hover:bg-surface-2",
              )}
            >
              <span aria-hidden className={cx("absolute inset-x-0 top-0 h-0.5 transition-colors", on ? "bg-ink" : "bg-transparent")} />
              <span className={cx("flex items-start gap-2 font-medium", on ? "text-ink" : "text-ink-2 group-hover:text-ink")}>
                <Icon name={ICONS[k]} size={18} className={cx("mt-[3px] shrink-0", on ? "text-ink" : "text-ink-3")} />
                {meta?.whatif_changes[k] ?? k}
              </span>
              <span className="text-sm leading-5 text-ink-3">{WHATIF_BLURB[k]}</span>
            </button>
          );
        })}
      </div>

      <div className="space-y-6">
        {kind === "panels" && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <Field label="Panels to add">
              <NumberInput value={forms.panels.add_kwp} onChange={(v) => v != null && set("panels", { ...forms.panels, add_kwp: v })} min={0.5} max={50} step={0.5} suffix="kWp" />
            </Field>
            <Field label="Export agreement">
              <Select
                value={forms.panels.export_mode}
                onChange={(export_mode) => set("panels", { ...forms.panels, export_mode })}
                options={[
                  { value: "none", label: "None" },
                  { value: "net_billing", label: "Net billing" },
                  { value: "net_metering", label: "Net metering" },
                ]}
              />
            </Field>
            <Field label="Cost, installed" hint="for the payback time">
              <NumberInput value={forms.panels.cost_rs} onChange={(cost_rs) => set("panels", { ...forms.panels, cost_rs })} allowEmpty min={0} max={100_000_000} step={10000} suffix="Rs" />
            </Field>
          </div>
        )}
        {kind === "battery" && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Inverter" as="div">
              <Segmented
                label="Inverter"
                value={forms.battery.setup}
                onChange={(setup) => set("battery", { ...forms.battery, setup })}
                options={[
                  { value: "ups", label: "UPS" },
                  { value: "hybrid", label: "Hybrid" },
                ]}
              />
            </Field>
            <Field label="Battery type" as="div">
              <Segmented
                label="Battery type"
                value={forms.battery.chemistry}
                onChange={(chemistry) => set("battery", { ...forms.battery, chemistry })}
                options={[
                  { value: "lead_acid", label: "Lead-acid" },
                  { value: "lithium", label: "Lithium" },
                ]}
              />
            </Field>
            <Field label="Battery size">
              <NumberInput value={forms.battery.capacity_kwh} onChange={(v) => v != null && set("battery", { ...forms.battery, capacity_kwh: v })} min={0.5} max={100} step={0.5} suffix="kWh" />
            </Field>
            <Field label="Cost" hint="counts wear, gives payback">
              <NumberInput value={forms.battery.cost_rs} onChange={(cost_rs) => set("battery", { ...forms.battery, cost_rs })} allowEmpty min={0} max={100_000_000} step={10000} suffix="Rs" />
            </Field>
          </div>
        )}
        {kind === "inverter_ac" &&
          (fixedAc ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
              <Field label="Cost of the new ACs" hint="for the payback time">
                <NumberInput value={forms.inverter_ac.cost_rs} onChange={(cost_rs) => set("inverter_ac", { cost_rs })} allowEmpty min={0} max={100_000_000} step={10000} suffix="Rs" />
              </Field>
            </div>
          ) : (
            <Notice>Your appliance list has no fixed-speed (non-inverter) AC to swap.</Notice>
          ))}
        {kind === "tariff" && (
          <Field label="Tariff version" className="max-w-2xl">
            <Select
              value={forms.tariffId || tariffs[0]?.id || ""}
              onChange={(tariffId) => set("tariffId", tariffId)}
              options={tariffs.map((t) => ({ value: t.id, label: `${t.id}: ${t.source_ref} (${t.status}, from ${t.effective_from})` }))}
            />
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <Button variant="primary" onClick={run} busy={busy} busyText="Planning 24 months of days…" disabled={kind === "inverter_ac" && !fixedAc}>
            Compare twelve months
          </Button>
          {result && result.kind !== kind && !busy && <span className="text-sm text-ink-3">The results below are for the previous choice.</span>}
        </div>
      </div>

      {busy && !data && <Loading text="Comparing…" className="py-16" />}
      {Boolean(error) && <ErrorBox error={error} />}
      {data && (
        <section aria-labelledby="whatif-result" className={cx("space-y-8 transition-opacity", busy && "opacity-55")}>
          <h2 id="whatif-result" className="text-[1.75rem] leading-9">
            {data.title}
          </h2>
          <StatRow>
            <Stat size="lg" tone={data.annual_saving > 0 ? "good" : undefined} label="Saving a year" value={rs(data.annual_saving)} sub={`${rs(data.annual_before)} → ${rs(data.annual_after)}`} />
            <Stat
              label="Pays for itself in"
              value={data.payback_years != null ? `${fixed(data.payback_years, 1)} years` : "–"}
              sub={data.cost_rs ? `On a cost of ${rs(data.cost_rs)}, without interest or price changes` : "Enter a cost to see this"}
            />
            <Stat label="Months compared" value={num(data.months.length, 0)} sub={data.months.length < 12 ? "Months without a published tariff are left out" : "Each planned the best way"} />
          </StatRow>
          {data.notes.length > 0 && (
            <ul className="space-y-1.5 border-l-2 border-rule pl-4 text-sm leading-6 text-ink-2">
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <PairBars
            title="Monthly bill, as now and with the change"
            subtitle="Rupees a month, both sides planned the best way."
            rows={whatIfRows(data.months)}
            xKey="month"
            unit="Rs"
            format={rupeeAxis}
            series={[
              { key: "before", label: "As now", color: pal.series[SLOT.usual] },
              { key: "after", label: "With the change", color: pal.series[SLOT.plan] },
            ]}
          />
        </section>
      )}
    </div>
  );
}

export function WhatIfScreen() {
  return (
    <WhenReady>
      <WhatIfBody />
    </WhenReady>
  );
}
