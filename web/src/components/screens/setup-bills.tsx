"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { RequireHome, useSetHome } from "@/components/app/home-guard";
import { WizardFrame } from "@/components/app/wizard";
import { BillImport } from "@/components/bill-reading/bill-import";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/feedback";
import { NumberInput, Select } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { ErrorBox } from "@/components/ui/notice";
import { Badge, Panel, Section } from "@/components/ui/page";
import { api } from "@/lib/api/client";
import type { BillRecord, Calibration, Household } from "@/lib/api/types";
import { MONTHS, fixed } from "@/lib/domain/format";
import { MATCH_LABEL, exportsSolar, isTou, newBillRow } from "@/lib/domain/household";
import { useApp } from "@/lib/state/app-state";

/** A labelled cell in a bill row: the label shows above the box on phones and in the header row on wider screens. */
function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <span className="mb-1 block text-[0.8125rem] font-medium sm:sr-only">{label}</span>
      {children}
    </div>
  );
}

function Bills({ home }: { home: Household }) {
  const { setSetupDone } = useApp();
  const set = useSetHome();
  const router = useRouter();
  const [calibration, setCalibration] = useState<Calibration[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<"compare" | "finish" | null>(null);
  const tou = isTou(home.sanctioned_load_kw);
  const exports = exportsSolar(home);
  const third = tou ? "Peak units" : exports ? "Units exported" : null;
  const columns = third ? "sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" : "sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]";

  const update = (i: number, change: Partial<BillRecord>) => {
    set({ bills: home.bills.map((b, j) => (j === i ? { ...b, ...change } : b)) });
    setCalibration(null);
  };

  const compare = async () => {
    setBusy("compare");
    setError(null);
    try {
      setCalibration(await api.calibrate(home));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const finish = async () => {
    setBusy("finish");
    setError(null);
    try {
      const result = await api.check(home);
      if (result.problems.length) {
        setError(new Error(result.problems.join(" ")));
        return;
      }
      setSetupDone(true);
      router.push("/plan");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <WizardFrame
      step={3}
      title="Your past bills"
      intro="Units from your last bills, as many months as you have (a year is best). They tune the appliance estimate to what your meter really recorded, separately for summer and winter."
      back="/setup/appliances"
      nextLabel="See my plan"
      onNext={finish}
      busy={busy === "finish"}
    >
      <Disclosure
        summary={
          <span className="flex items-center gap-2">
            Add months from a bill
            <span className="font-normal text-ink-3">its history table fills up to a year</span>
          </span>
        }
        className="border-b"
      >
        <BillImport mode="add-bills" />
      </Disclosure>

      <Section
        title="Bills"
        description="Optional, but the plan is much closer to your real bill with them."
        aside={
          <Button size="sm" onClick={() => set({ bills: [...home.bills, newBillRow(home.bills, tou)] })}>
            <Icon name="plus" size={16} />
            Add a month
          </Button>
        }
      >
        {home.bills.length === 0 ? (
          <p className="text-[0.9375rem] text-ink-2">No bills yet. Without them the plan goes by the appliance list alone.</p>
        ) : (
          <div>
            <div aria-hidden className={`hidden gap-3 border-b border-rule-strong pb-2 font-mono text-[0.6875rem] uppercase tracking-[0.06em] text-ink-3 sm:grid ${columns}`}>
              <span>Month</span>
              <span>Units</span>
              {third && <span>{third}</span>}
              <span>Bill total</span>
              <span className="w-11" />
            </div>
            <ul className="divide-y divide-rule">
              {home.bills.map((b, i) => (
                <li key={i} className={`grid grid-cols-2 items-end gap-3 py-3 ${columns}`}>
                  <Cell label="Month" className="col-span-2 sm:col-span-1">
                    <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
                      <Select value={b.month} onChange={(month) => update(i, { month })} options={MONTHS.map((m, k) => ({ value: k + 1, label: m.slice(0, 3) }))} label="Month" />
                      <NumberInput value={b.year} onChange={(v) => v != null && update(i, { year: v })} min={2015} max={2100} label="Year" />
                    </div>
                  </Cell>
                  <Cell label="Units">
                    <NumberInput value={b.units} onChange={(v) => v != null && update(i, { units: v })} min={0} max={100000} suffix="kWh" label="Units" />
                  </Cell>
                  {tou ? (
                    <Cell label="Peak units">
                      <NumberInput value={b.peak_units} onChange={(peak_units) => update(i, { peak_units })} allowEmpty min={0} max={100000} suffix="kWh" label="Peak units" />
                    </Cell>
                  ) : exports ? (
                    <Cell label="Units exported">
                      <NumberInput value={b.export_units} onChange={(v) => update(i, { export_units: v ?? 0 })} min={0} max={100000} suffix="kWh" label="Units exported" />
                    </Cell>
                  ) : null}
                  <Cell label="Bill total (optional)">
                    <NumberInput value={b.amount_rs} onChange={(amount_rs) => update(i, { amount_rs })} allowEmpty min={0} max={10_000_000} suffix="Rs" label="Bill total" />
                  </Cell>
                  <Button
                    variant="danger"
                    className="w-11 px-0"
                    onClick={() => {
                      set({ bills: home.bills.filter((_, j) => j !== i) });
                      setCalibration(null);
                    }}
                    aria-label={`Remove ${MONTHS[b.month - 1]} ${b.year}`}
                  >
                    <Icon name="trash" size={17} />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-4 border-t border-rule pt-4">
              <Button onClick={compare} busy={busy === "compare"} busyText="Comparing…">
                Compare with my appliances
              </Button>
            </div>
          </div>
        )}
      </Section>

      {busy === "compare" && !calibration && <Loading text="Comparing…" />}
      {calibration && (
        <Panel title="How your bills compare" subtitle="Units a day on your bills against what the appliance list takes from the grid. The plan uses the list; the bills are a check.">
          <ul className="divide-y divide-rule">
            {calibration.map((c) => (
              <li key={c.season} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-6">
                <div className="space-y-1">
                  <p className="font-medium">{c.season === "summer" ? "Summer" : "Winter"}</p>
                  <p className="text-sm leading-6 text-ink-2">{c.message}</p>
                </div>
                <div className="tabular sm:text-right">
                  {c.bill_months.length > 0 ? (
                    <>
                      <p>
                        {fixed(c.billed_per_day, 1)} billed vs {fixed(c.estimated_per_day, 1)} estimated
                      </p>
                      <p className="mt-1">{c.match === "close" ? <Badge tone="good">{MATCH_LABEL.close}</Badge> : c.match !== "none" ? <Badge tone="warn">{MATCH_LABEL[c.match]}</Badge> : null}</p>
                    </>
                  ) : (
                    <Badge>no bills</Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {Boolean(error) && <ErrorBox error={error} />}
    </WizardFrame>
  );
}

export function BillsScreen() {
  return <RequireHome>{(home) => <Bills home={home} />}</RequireHome>;
}
