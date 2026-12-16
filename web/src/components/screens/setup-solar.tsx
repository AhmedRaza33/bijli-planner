"use client";

import { useRouter } from "next/navigation";
import { RequireHome, useSetHome } from "@/components/app/home-guard";
import { WizardFrame } from "@/components/app/wizard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Field, HourSelect, NumberInput, Segmented, Toggle } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Footnote, Section } from "@/components/ui/page";
import type { Household, OutageWindow, StorageSystem } from "@/lib/api/types";
import { plural } from "@/lib/domain/format";
import { NEW_OUTAGE, withBackup } from "@/lib/domain/household";
import { useApp } from "@/lib/state/app-state";

function Solar({ home }: { home: Household }) {
  const { meta } = useApp();
  const set = useSetHome();
  const router = useRouter();
  const s = home.storage;
  const setStorage = (change: Partial<StorageSystem>) => s && set({ storage: { ...s, ...change } });
  const chem = s ? meta?.chemistry[s.chemistry] : undefined;
  const backed = home.appliances.filter((a) => a.on_backup).length;
  const setOutage = (i: number, change: Partial<OutageWindow>) => set({ outages: home.outages.map((o, j) => (j === i ? { ...o, ...change } : o)) });

  return (
    <WizardFrame step={3} title="Solar and backup" intro="Skip what you don't have." back="/setup/connection" onNext={() => router.push("/setup/appliances")}>
      <Section title="Solar panels" description="Total panel size, from the installer's quote or the inverter screen.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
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
          <Field label="Selling spare solar to the grid" as="div">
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
            <Footnote className="mt-1 max-w-[60ch]">
              Net billing pays the national average purchase price for exported units; older net-metering agreements credit them at the off-peak rate. Without an agreement, solar the house can&apos;t use at
              once is wasted.
            </Footnote>
          </Field>
        )}
      </Section>

      <Section title="Backup" description="A UPS charges from the grid and runs in load-shedding. A hybrid inverter also stores spare solar.">
        <Segmented
          label="Backup"
          value={s ? s.setup : "none"}
          onChange={(v) => set(withBackup(home, v as "none" | "ups" | "hybrid"))}
          options={[
            { value: "none", label: "None" },
            { value: "ups", label: "UPS" },
            { value: "hybrid", label: "Hybrid inverter" },
          ]}
        />
        {s && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field label="Battery type" as="div">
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
              <Field label="Battery size" help="volts × amp-hours ÷ 1000, e.g. 2 × 12 V × 100 Ah = 2.4 kWh">
                <NumberInput value={s.capacity_kwh} onChange={(v) => v != null && setStorage({ capacity_kwh: v })} min={0.1} max={200} step={0.1} suffix="kWh" />
              </Field>
              <Field label="Always keep in reserve" hint="for surprise load-shedding">
                <NumberInput value={s.reserve_kwh} onChange={(v) => setStorage({ reserve_kwh: v ?? 0 })} min={0} max={200} step={0.1} suffix="kWh" />
              </Field>
              <Field label="Battery price" hint="optional" help="Counts battery wear, and payback in What-if.">
                <NumberInput value={s.price_rs} onChange={(price_rs) => setStorage({ price_rs })} allowEmpty min={0} max={10_000_000} step={1000} suffix="Rs" />
              </Field>
            </div>
            {s.setup === "hybrid" && (
              <Toggle checked={s.grid_charging_allowed} onChange={(grid_charging_allowed) => setStorage({ grid_charging_allowed })} label="Allow charging from the grid" hint="If off, the battery charges only from solar." />
            )}
            <Disclosure summary="Battery details (defaults shown)">
              <div className="grid grid-cols-1 gap-5 pt-1 sm:grid-cols-2">
                <Field label="Usable share" hint={chem ? `default ${Math.round(chem.usable * 100)}%` : undefined}>
                  <NumberInput value={s.usable_fraction} onChange={(usable_fraction) => setStorage({ usable_fraction })} allowEmpty min={0.05} max={1} step={0.05} placeholder={chem ? String(chem.usable) : ""} />
                </Field>
                <Field label="Round-trip efficiency" hint={chem ? `default ${Math.round(chem.round_trip * 100)}%` : undefined}>
                  <NumberInput value={s.round_trip_eff} onChange={(round_trip_eff) => setStorage({ round_trip_eff })} allowEmpty min={0.3} max={1} step={0.01} placeholder={chem ? String(chem.round_trip) : ""} />
                </Field>
                <Field label="Inverter efficiency" hint={s.setup === "ups" ? "default 88%" : "default 93%"}>
                  <NumberInput value={s.inverter_eff} onChange={(inverter_eff) => setStorage({ inverter_eff })} allowEmpty min={0.3} max={1} step={0.01} />
                </Field>
                <Field label="Cycle life" hint={chem ? `default ${chem.cycles.toLocaleString("en-US")}` : undefined}>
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
            </Disclosure>
            <Footnote>{backed > 0 ? `${backed} ${plural(backed, "appliance is", "appliances are")} on the backed-up circuit.` : "Mark which appliances run on the backup in the next step."}</Footnote>
          </div>
        )}
      </Section>

      <Section
        title="Load-shedding"
        description="Hours when the grid is usually off. Leave it empty if you don't have load-shedding."
        aside={
          <Button size="sm" onClick={() => set({ outages: [...home.outages, { ...NEW_OUTAGE }] })}>
            <Icon name="plus" size={16} />
            Add hours
          </Button>
        }
      >
        {home.outages.length === 0 ? (
          <p className="text-[0.9375rem] text-ink-2">No load-shedding entered.</p>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule">
            {home.outages.map((w, i) => (
              <li key={i} className="grid grid-cols-2 items-end gap-4 py-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <Field label="From">
                  <HourSelect value={w.start_hour} onChange={(start_hour) => setOutage(i, { start_hour })} />
                </Field>
                <Field label="Until">
                  <HourSelect value={w.end_hour} onChange={(end_hour) => setOutage(i, { end_hour })} allow24 />
                </Field>
                <Field label="Days a week">
                  <NumberInput value={w.days_per_week} onChange={(v) => v != null && setOutage(i, { days_per_week: v })} min={0} max={7} step={1} />
                </Field>
                <Button variant="danger" onClick={() => set({ outages: home.outages.filter((_, j) => j !== i) })} aria-label={`Remove load-shedding ${i + 1}`}>
                  <Icon name="trash" size={17} />
                  <span className="sm:sr-only">Remove</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </WizardFrame>
  );
}

export function SolarScreen() {
  return <RequireHome>{(home) => <Solar home={home} />}</RequireHome>;
}
