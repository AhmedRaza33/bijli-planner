"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RequireHome, useSetHome } from "@/components/app/home-guard";
import { WizardFrame } from "@/components/app/wizard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Field, HourSelect, NumberInput, Segmented, Toggle } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Footnote, Section } from "@/components/ui/page";
import type { Household, OutageWindow, StorageSystem } from "@/lib/api/types";
import { num, plural } from "@/lib/domain/format";
import { NEW_OUTAGE, withBackup } from "@/lib/domain/household";
import { useApp } from "@/lib/state/app-state";

/** Panels on Pakistani roofs are mostly 540–585 W; the count is what people know. */
const PANEL_W = 585;

function Solar({ home }: { home: Household }) {
  const { meta } = useApp();
  const set = useSetHome();
  const router = useRouter();
  const s = home.storage;
  const setStorage = (change: Partial<StorageSystem>) => s && set({ storage: { ...s, ...change } });
  const chem = s ? meta?.chemistry[s.chemistry] : undefined;
  const backed = home.appliances.filter((a) => a.on_backup).length;
  const setOutage = (i: number, change: Partial<OutageWindow>) => set({ outages: home.outages.map((o, j) => (j === i ? { ...o, ...change } : o)) });

  const [hasSolar, setHasSolar] = useState(home.pv_kwp > 0);
  const [panelW, setPanelW] = useState(PANEL_W);
  const [panels, setPanels] = useState<number | null>(home.pv_kwp > 0 ? Math.max(1, Math.round((home.pv_kwp * 1000) / PANEL_W)) : null);
  // Panels unless the size on file isn't a whole number of 585 W panels.
  const [by, setBy] = useState<"panels" | "kw">(home.pv_kwp > 0 && Math.abs(Math.round((home.pv_kwp * 1000) / PANEL_W) * PANEL_W - home.pv_kwp * 1000) > 1 ? "kw" : "panels");
  const kwFrom = (count: number | null, watts: number) => (count && count > 0 ? Math.round(count * watts) / 1000 : 0);

  const chooseSolar = (yes: boolean) => {
    setHasSolar(yes);
    if (!yes) {
      // No panels: a hybrid inverter has nothing to store, so it becomes a UPS.
      set({ pv_kwp: 0, ...(s?.setup === "hybrid" ? withBackup(home, "ups") : {}) });
    } else if (home.pv_kwp === 0 && panels) {
      set({ pv_kwp: kwFrom(panels, panelW) });
    }
  };
  const battery: "none" | "ups" | "hybrid" = s ? s.setup : "none";

  return (
    <WizardFrame step={2} title="Your solar" intro="Skip this if you don't have solar panels." back="/start" onNext={() => router.push("/setup/appliances")}>
      <Section title="Do you have solar panels?">
        <Segmented
          label="Solar panels"
          value={hasSolar ? "yes" : "no"}
          onChange={(v) => chooseSolar(v === "yes")}
          options={[
            { value: "no", label: "No" },
            { value: "yes", label: "Yes" },
          ]}
        />
        {hasSolar && (
          <div className="space-y-5">
            <Segmented
              label="How to enter the size"
              size="sm"
              value={by}
              onChange={(v) => setBy(v)}
              options={[
                { value: "panels", label: "Number of panels" },
                { value: "kw", label: "Total size in kW" },
              ]}
            />
            {by === "panels" ? (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field label="How many panels?">
                  <NumberInput
                    value={panels}
                    onChange={(n) => {
                      setPanels(n);
                      set({ pv_kwp: kwFrom(n, panelW) });
                    }}
                    allowEmpty
                    min={1}
                    max={200}
                    step={1}
                    suffix="panels"
                  />
                </Field>
                <Field label="Each panel" hint="on its label; most are 585 W">
                  <NumberInput
                    value={panelW}
                    onChange={(w) => {
                      if (w == null) return;
                      setPanelW(w);
                      set({ pv_kwp: kwFrom(panels, w) });
                    }}
                    min={100}
                    max={800}
                    step={5}
                    suffix="W"
                  />
                </Field>
              </div>
            ) : (
              <Field label="Total solar size" hint="from the installer's quote or the inverter">
                <NumberInput value={home.pv_kwp} onChange={(v) => set({ pv_kwp: v ?? 0 })} min={0} max={100} step={0.1} suffix="kW" />
              </Field>
            )}
            {home.pv_kwp > 0 && (
              <p className="flex items-center gap-2 text-[0.9375rem] text-ink-2">
                <Icon name="sun" size={18} className="text-sun" />
                {by === "panels" && panels ? `${panels} × ${panelW} W = ` : ""}
                <span className="font-medium text-ink">{num(home.pv_kwp, 2)} kW of solar</span>
              </p>
            )}
          </div>
        )}
      </Section>

      <Section title={hasSolar ? "Do your panels charge batteries?" : "Do you have a UPS with batteries?"} description={hasSolar ? undefined : "For load-shedding. Skip it if you don't."}>
        <Segmented
          label="Batteries"
          value={battery === "none" ? "none" : "battery"}
          onChange={(v) => set(withBackup(home, v === "none" ? "none" : hasSolar ? "hybrid" : "ups"))}
          options={
            hasSolar
              ? [
                  { value: "none", label: "No, daytime only" },
                  { value: "battery", label: "Yes, with batteries" },
                ]
              : [
                  { value: "none", label: "No" },
                  { value: "battery", label: "Yes, a UPS" },
                ]
          }
        />
        {s && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field label="Battery type" as="div">
              <Segmented
                label="Battery type"
                value={s.chemistry}
                onChange={(chemistry) => setStorage({ chemistry })}
                options={[
                  { value: "lead_acid", label: "Lead-acid" },
                  { value: "lithium", label: "Lithium" },
                ]}
              />
            </Field>
            <Field label="Battery size" help="Volts × amp-hours ÷ 1000. Two 12 V 100 Ah batteries = 2.4 kWh.">
              <NumberInput value={s.capacity_kwh} onChange={(v) => v != null && setStorage({ capacity_kwh: v })} min={0.1} max={200} step={0.1} suffix="kWh" />
            </Field>
          </div>
        )}
      </Section>

      <Disclosure summary="More options (selling to the grid, load-shedding hours, battery details)" className="border-y border-rule">
        <div className="space-y-10 pb-4 pt-2">
          {home.pv_kwp > 0 && (
            <div className="space-y-5">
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
                  Net billing pays the national average purchase price for exported units; older net-metering agreements credit them at the off-peak rate. Without an agreement, solar the house can&apos;t use
                  at once is wasted.
                </Footnote>
              </Field>
              <Field label="Extra losses" hint="shade, dust, old panels">
                <NumberInput value={home.extra_loss_pct} onChange={(v) => set({ extra_loss_pct: v ?? 0 })} min={0} max={90} suffix="%" />
              </Field>
            </div>
          )}

          {s && (
            <div className="space-y-5">
              {hasSolar && (
                <Field label="Kind of backup" as="div">
                  <Segmented
                    label="Kind of backup"
                    value={s.setup}
                    onChange={(v) => set(withBackup(home, v))}
                    options={[
                      { value: "hybrid", label: "Hybrid inverter (stores solar)" },
                      { value: "ups", label: "UPS (charges from the grid)" },
                    ]}
                  />
                </Field>
              )}
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field label="Always keep in reserve" hint="for surprise load-shedding">
                  <NumberInput value={s.reserve_kwh} onChange={(v) => setStorage({ reserve_kwh: v ?? 0 })} min={0} max={200} step={0.1} suffix="kWh" />
                </Field>
                <Field label="Battery price" hint="optional" help="Counts battery wear, and payback in What-if.">
                  <NumberInput value={s.price_rs} onChange={(price_rs) => setStorage({ price_rs })} allowEmpty min={0} max={10_000_000} step={1000} suffix="Rs" />
                </Field>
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
              {s.setup === "hybrid" && (
                <Toggle checked={s.grid_charging_allowed} onChange={(grid_charging_allowed) => setStorage({ grid_charging_allowed })} label="Allow charging from the grid" hint="If off, the battery charges only from solar." />
              )}
              <Footnote>{backed > 0 ? `${backed} ${plural(backed, "appliance is", "appliances are")} on the backed-up circuit.` : "Mark which appliances run on the backup in the next step."}</Footnote>
            </div>
          )}

          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">Load-shedding</p>
                <p className="text-sm text-ink-2">Hours when the grid is usually off. Leave it empty if you don&apos;t have load-shedding.</p>
              </div>
              <Button size="sm" onClick={() => set({ outages: [...home.outages, { ...NEW_OUTAGE }] })}>
                <Icon name="plus" size={16} />
                Add hours
              </Button>
            </div>
            {home.outages.length > 0 && (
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
          </div>
        </div>
      </Disclosure>
    </WizardFrame>
  );
}

export function SolarScreen() {
  return <RequireHome>{(home) => <Solar home={home} />}</RequireHome>;
}
