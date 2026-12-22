"use client";

import { useRouter } from "next/navigation";
import { RequireHome, useSetHome } from "@/components/app/home-guard";
import { WizardFrame } from "@/components/app/wizard";
import { BillImport } from "@/components/bill-reading/bill-import";
import { Disclosure } from "@/components/ui/disclosure";
import { Field, NumberInput, Segmented, Select, TextInput, Toggle } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Section } from "@/components/ui/page";
import type { Household } from "@/lib/api/types";
import { CLASS_HELP, isTou } from "@/lib/domain/household";
import { useApp } from "@/lib/state/app-state";

function Connection({ home }: { home: Household }) {
  const { meta } = useApp();
  const set = useSetHome();
  const router = useRouter();
  const utilities = meta?.utilities ?? [];
  const cities = meta?.cities ?? [home.city];
  return (
    <WizardFrame step={1} title="Your connection" intro="The basics from your electricity bill." back="/start" onNext={() => router.push("/setup/solar")}>
      <Disclosure
        summary={
          <span className="flex items-center gap-2">
            Fill these in from a bill
            <span className="font-normal text-ink-3">PDF or a photo</span>
          </span>
        }
        className="border-b"
      >
        <BillImport mode="update-home" />
      </Disclosure>

      <Section title="The connection" description="Your company and sanctioned load set the tariff; the city sets the sun and the weather.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Name for this home">
            <TextInput value={home.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} />
          </Field>
          <Field label="City" hint="for the solar and weather data">
            <Select
              value={home.city}
              onChange={(city) => {
                const utility = meta?.locations.find((l) => l.name === city)?.default_utility;
                set({ city, ...(utility ? { utility } : {}) });
              }}
              options={(cities.includes(home.city) ? cities : [home.city, ...cities]).map((c) => ({ value: c, label: c }))}
            />
          </Field>
          <Field label="Electricity company">
            <Select
              value={home.utility}
              onChange={(utility) => set({ utility })}
              options={utilities.length ? utilities.map((u) => ({ value: u.code, label: u.name })) : [{ value: home.utility, label: home.utility }]}
            />
          </Field>
          <Field label="Sanctioned load" hint="“Sanctioned Load” on the bill">
            <NumberInput value={home.sanctioned_load_kw} onChange={(v) => v != null && set({ sanctioned_load_kw: v })} min={0.1} max={1000} step={0.5} suffix="kW" />
          </Field>
          <Field label="Phase" as="div">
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
        {isTou(home.sanctioned_load_kw) && (
          <Notice>With 5 kW or more, homes are billed on a time-of-use meter: peak hours cost more, so the plan moves what it can out of them.</Notice>
        )}
        <Toggle checked={home.filer} onChange={(filer) => set({ filer })} label="Income-tax filer" hint="On the Active Taxpayer List. Non-filers pay extra tax on bills above Rs 25,000." />
        <Disclosure summary="More: adjustments and limits">
          <div className="grid grid-cols-1 gap-5 pt-1 sm:grid-cols-2">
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
        </Disclosure>
      </Section>
    </WizardFrame>
  );
}

export function ConnectionScreen() {
  return <RequireHome>{(home) => <Connection home={home} />}</RequireHome>;
}
