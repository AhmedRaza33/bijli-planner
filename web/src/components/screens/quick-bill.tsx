"use client";

import { useState } from "react";
import { WhenReady } from "@/components/app/home-guard";
import { BillImport } from "@/components/bill-reading/bill-import";
import { Button, ButtonLink, TextLink } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/feedback";
import { Field, NumberInput, Segmented, Select, Toggle } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { Footnote, PageHeader } from "@/components/ui/page";
import { api } from "@/lib/api/client";
import type { BillCheck } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { quickBillFrom } from "@/lib/domain/bill-reading/apply";
import { CLASS_LABEL, MONTHS, num, rs } from "@/lib/domain/format";
import { isTou } from "@/lib/domain/household";
import { quickBillBody, quickBillDefaults, quickBillReady, type QuickBillForm } from "@/lib/domain/requests";
import { useApp } from "@/lib/state/app-state";
import { BillLines } from "./bill";

function QuickBillBody() {
  const { meta, household } = useApp();
  const [form, setForm] = useState<QuickBillForm>(() => quickBillDefaults(household));
  const [fromBill, setFromBill] = useState<{ payable: number | null; units: number | null } | null>(null);
  const [result, setResult] = useState<{ check: BillCheck; form: QuickBillForm } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<QuickBillForm>) => setForm((f) => ({ ...f, ...change }));
  const tou = isTou(form.sanctioned_load_kw);
  const ready = quickBillReady(form);

  const run = async (f: QuickBillForm = form) => {
    setBusy(true);
    setError(null);
    try {
      setResult({ check: await api.billCheck(quickBillBody(f)), form: f });
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const stale = result && JSON.stringify(result.form) !== JSON.stringify(form);
  const bill = result?.check.bill;
  const compareWith = fromBill && fromBill.payable != null && result && fromBill.units === result.form.units ? fromBill.payable : null;

  return (
    <div className="space-y-10">
      <PageHeader title="Quick bill check" intro="The units on your bill, and every charge worked out from the published tariff. No home to set up." />

      <Disclosure summary={<span className="flex items-center gap-2">Fill this in from a bill <span className="font-normal text-ink-3">PDF or a photo</span></span>} className="border-y border-rule">
        <BillImport
          mode="quick-bill"
          onApply={(values) => {
            const { form: next, filled } = quickBillFrom(values, form);
            setForm(next);
            setFromBill({ payable: values.payable, units: values.units });
            if (quickBillReady(next) && next.year >= 2026) void run(next);
            return filled;
          }}
        />
      </Disclosure>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <form
          className="space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void run();
          }}
        >
          <Field label="Electricity company">
            <Select value={form.utility} onChange={(utility) => set({ utility })} options={(meta?.utilities ?? [{ code: form.utility, name: form.utility }]).map((u) => ({ value: u.code, label: u.name }))} />
          </Field>
          <Field label="Bill month" as="div">
            <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
              <Select value={form.month} onChange={(month) => set({ month })} options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))} label="Month" />
              <NumberInput value={form.year} onChange={(v) => v != null && set({ year: v })} min={2026} max={2100} label="Year" />
            </div>
          </Field>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field label="Sanctioned load">
              <NumberInput value={form.sanctioned_load_kw} onChange={(v) => v != null && set({ sanctioned_load_kw: v })} min={0.1} max={1000} step={0.5} suffix="kW" />
            </Field>
            <Field label="Units this month">
              <NumberInput value={form.units} onChange={(v) => v != null && set({ units: v })} min={0} max={100000} suffix="kWh" />
            </Field>
            {tou && (
              <Field label="Peak units" hint="on time-of-use meters">
                <NumberInput value={form.peak_units} onChange={(peak_units) => set({ peak_units })} allowEmpty min={0} max={100000} suffix="kWh" />
              </Field>
            )}
            <Field label="Phase" as="div">
              <Segmented
                label="Phase"
                value={form.phase}
                onChange={(phase) => set({ phase })}
                options={[
                  { value: 1, label: "Single" },
                  { value: 3, label: "Three" },
                ]}
              />
            </Field>
          </div>
          <Toggle checked={form.filer} onChange={(filer) => set({ filer })} label="Income-tax filer" hint="Non-filers pay extra tax on bills above Rs 25,000." />
          <Disclosure summary="Solar exports" className="border-y border-rule">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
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
          </Disclosure>
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" variant="primary" busy={busy} disabled={!ready}>
              Work out the bill
            </Button>
            {!ready && <span className="text-sm text-ink-3">Enter the peak units too.</span>}
          </div>
        </form>

        <div aria-live="polite" className="min-w-0">
          {busy && !bill && <Loading className="py-16" />}
          {Boolean(error) && <ErrorBox error={error} />}
          {!bill && !busy && !error && (
            <div className="flex h-full min-h-48 flex-col justify-center border-y border-dashed border-rule-strong py-10 text-center lg:border lg:px-8">
              <p className="font-display text-2xl leading-8 text-ink-2">Every line of the bill appears here.</p>
              <p className="mt-2 text-sm text-ink-3">Energy, fixed charges, adjustments and taxes, each with the rule it comes from.</p>
            </div>
          )}
          {bill && result && (
            <section aria-labelledby="quick-result" className={cx("space-y-5 transition-opacity duration-200", (busy || stale) && "opacity-55")}>
              <div className="space-y-2">
                <p className="eyebrow">Worked out</p>
                <h2 id="quick-result" className="figure text-[2.75rem] leading-none">
                  About {rs(bill.net_cost)}
                </h2>
                <p className="text-[0.9375rem] leading-6 text-ink-2">
                  {num(bill.billed_units, 0)} units, billed as {CLASS_LABEL[result.check.class] ?? result.check.class}. {result.check.class_reason}
                </p>
                {stale && <p className="text-sm text-warn-ink">The form has changed since. Work it out again to update this.</p>}
              </div>
              {compareWith != null && (
                <p className="flex items-start gap-2 rounded-md bg-surface-2 px-4 py-3 text-[0.9375rem] leading-6">
                  <Icon name="bill" size={18} className="mt-0.5 shrink-0 text-ink-3" />
                  <span>
                    Your bill says {rs(compareWith)} payable,{" "}
                    {Math.abs(compareWith - bill.net_cost) < Math.max(100, bill.net_cost * 0.03)
                      ? "which matches."
                      : `${rs(Math.abs(compareWith - bill.net_cost))} ${compareWith > bill.net_cost ? "more" : "less"}. Arrears, fuel adjustments announced later and rounding explain most differences.`}
                  </span>
                </p>
              )}
              <BillLines bill={bill} caption="Every line of the worked-out bill" />
              {bill.warnings.map((w) => (
                <Notice key={w} tone="warning">
                  {w}
                </Notice>
              ))}
              <Footnote>
                Rates from {result.check.tariff.source_ref}, in effect from {result.check.tariff.effective_from}. <TextLink href={result.check.tariff.source_url}>Source</TextLink>. Worked out from the
                units entered; a real bill can differ when the company adds adjustments announced later.
              </Footnote>
            </section>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-8">
        <p className="text-[1.0625rem] leading-7">Want to bring it down? A plan moves what you run to the cheaper hours.</p>
        <ButtonLink href="/start">
          Make a full plan
          <Icon name="arrowRight" size={18} />
        </ButtonLink>
      </div>
    </div>
  );
}

export function QuickBillScreen() {
  return (
    <WhenReady>
      <QuickBillBody />
    </WhenReady>
  );
}
