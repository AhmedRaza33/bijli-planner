"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { RequireHome, useSetHome } from "@/components/app/home-guard";
import { WizardFrame } from "@/components/app/wizard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Field, HourSelect, NumberInput, Select, Stepper, TextInput, Toggle } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { Badge, Section } from "@/components/ui/page";
import { api, errorMessage } from "@/lib/api/client";
import type { Appliance, Calibration, Household, Match, Role, RunMode } from "@/lib/api/types";
import { num, plural } from "@/lib/domain/format";
import { ROLE_HELP, ROLE_LABEL, RUN_HELP, RUN_LABEL, MATCH_LABEL, applianceFrom, isAc, isMovable, monthlyUnits, seasonOf } from "@/lib/domain/household";
import { useApp } from "@/lib/state/app-state";

const ROLE_TONE: Record<Role, "neutral" | "accent" | "sun"> = { essential: "neutral", flexible: "accent", comfort: "sun" };

function ApplianceRow({ appliance, open, onToggle, onChange, onRemove, hasBackup }: { appliance: Appliance; open: boolean; onToggle: (open: boolean) => void; onChange: (a: Appliance) => void; onRemove: () => void; hasBackup: boolean }) {
  const { meta } = useApp();
  const type = meta?.appliances.find((t) => t.id === appliance.type_id);
  const set = (change: Partial<Appliance>) => onChange({ ...appliance, ...change });
  const movable = isMovable(appliance);
  return (
    <li>
      <details open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)} className="group">
        <summary className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3.5 transition-colors hover:bg-surface-2 sm:px-2">
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {appliance.name}
              {appliance.quantity !== 1 && <span className="font-normal text-ink-2"> × {appliance.quantity}</span>}
            </span>
            <span className="text-[0.8125rem] text-ink-3">
              {num(appliance.power_w, 0)} W · {num(appliance.hours_summer, 1)} h a day in summer
              {appliance.quantity === 0 && " · not counted (none)"}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <Badge tone={ROLE_TONE[appliance.role]} className="hidden sm:inline-flex">
              {ROLE_LABEL[appliance.role]}
            </Badge>
            {appliance.on_backup && (
              <Badge tone="accent" className="hidden sm:inline-flex">
                Backup
              </Badge>
            )}
            <Icon name="chevronDown" size={18} className="text-ink-3 transition-transform duration-200 group-open:rotate-180" />
          </span>
        </summary>
        <div className="space-y-5 pb-6 pt-2 sm:px-2">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Name" className="min-w-[12rem] flex-1">
              <TextInput value={appliance.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} />
            </Field>
            <Field label="How many" as="div">
              <Stepper value={appliance.quantity} onChange={(quantity) => set({ quantity })} min={0} label={`${appliance.name}, how many`} />
            </Field>
            <Button variant="danger" onClick={onRemove} aria-label={`Remove ${appliance.name}`}>
              <Icon name="trash" size={17} />
              Remove
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Power" hint={type ? `usually ${type.power_min_w}–${type.power_max_w} W` : undefined}>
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
            <Field label="Kind" help={ROLE_HELP[appliance.role]}>
              <Select value={appliance.role} onChange={(role) => set({ role })} options={(["essential", "flexible", "comfort"] as Role[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
            </Field>
            <Field label="How it runs" help={RUN_HELP[appliance.run]}>
              <Select value={appliance.run} onChange={(run) => set({ run })} options={(["fixed", "pausable", "one_go"] as RunMode[]).map((r) => ({ value: r, label: RUN_LABEL[r] }))} />
            </Field>
            <Field label="Usually starts">
              <HourSelect value={appliance.usual_start} onChange={(usual_start) => set({ usual_start })} />
            </Field>
            {movable && (
              <Field label="Allowed between" as="div">
                <div className="grid grid-cols-2 gap-2">
                  <HourSelect value={appliance.window_start} onChange={(window_start) => set({ window_start })} label="Earliest" />
                  <HourSelect value={appliance.window_end} onChange={(window_end) => set({ window_end })} allow24 label="Latest" />
                </div>
              </Field>
            )}
            {appliance.run === "pausable" && (
              <Field label="Shortest run" help="So it isn't switched on for 5 minutes.">
                <NumberInput value={appliance.min_run_minutes} onChange={(v) => set({ min_run_minutes: v ?? 0 })} min={0} max={240} step={5} suffix="min" />
              </Field>
            )}
          </div>
          {(hasBackup || (isAc(appliance) && appliance.role === "comfort")) && (
            <div className="flex flex-wrap gap-x-10 gap-y-4">
              {hasBackup && <Toggle checked={appliance.on_backup} onChange={(on_backup) => set({ on_backup })} label="On the backup" />}
              {isAc(appliance) && appliance.role === "comfort" && (
                <Toggle checked={appliance.precool} onChange={(precool) => set({ precool })} label="Allow pre-cooling" hint="Cool the room a little earlier when power is cheaper or solar; never warmer than usual." className="max-w-md" />
              )}
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

const COMMON = [/^ceiling fan/i, /led/i, /fridge|refrigerator/i, /inverter ac, 1\.5/i, /water motor|pump/i, /washing machine/i, /^iron/i, /\btv\b/i, /geyser|water heater/i, /microwave/i];

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function Appliances({ home }: { home: Household }) {
  const { meta, settings, setSetupDone } = useApp();
  const set = useSetHome();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; matches: Match[] }>({ q: "", matches: [] });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const debounced = useDebounced(query.trim(), 250);
  const searching = debounced.length >= 2;

  useEffect(() => {
    if (debounced.length < 2) return;
    const controller = new AbortController();
    api.search(debounced, controller.signal).then(
      (matches) => setFound({ q: debounced, matches }),
      (error) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setFound({ q: debounced, matches: [] });
      },
    );
    return () => controller.abort();
  }, [debounced]);

  const matches = searching && found.q === debounced ? found.matches : [];
  const totals = useMemo(() => ({ summer: monthlyUnits(home.appliances, "summer"), winter: monthlyUnits(home.appliances, "winter") }), [home.appliances]);
  const hasAc = home.appliances.some((a) => isAc(a) && a.quantity > 0);
  const season = seasonOf(settings.month);
  // The bills are a check on the list, not a correction: ask how the list compares, after solar.
  const [calibration, setCalibration] = useState<{ key: string; seasons: Calibration[] } | null>(null);
  const checkKey = useDebounced(home.bills.length ? JSON.stringify(home) : "", 600);
  useEffect(() => {
    if (!checkKey) return;
    let live = true;
    api.calibrate(JSON.parse(checkKey) as Household).then(
      (seasons) => live && setCalibration({ key: checkKey, seasons }),
      () => live && setCalibration(null),
    );
    return () => {
      live = false;
    };
  }, [checkKey]);
  const check = calibration && checkKey ? calibration.seasons.find((c) => c.season === season) : undefined;
  // Quick picks: the everyday appliances, first match for each, not already in the list.
  const common = useMemo(() => {
    const types = meta?.appliances ?? [];
    const have = new Set(home.appliances.map((a) => a.type_id));
    return COMMON.map((re) => types.find((t) => re.test(t.name))).filter((t, i, all): t is NonNullable<typeof t> => t != null && !have.has(t.id) && all.indexOf(t) === i);
  }, [meta, home.appliances]);

  const add = (typeId: string) => {
    const type = meta?.appliances.find((t) => t.id === typeId);
    if (!type) return;
    const appliance = applianceFrom(type, home.appliances);
    set({ appliances: [...home.appliances, appliance] });
    setOpen((current) => new Set(current).add(appliance.key));
    setQuery("");
  };

  const next = async () => {
    setBusy(true);
    try {
      const result = await api.check(home);
      setProblems(result.problems);
      if (result.problems.length === 0) {
        setSetupDone(true);
        router.push("/plan");
      }
    } catch (error) {
      setProblems([errorMessage(error)]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <WizardFrame
      step={3}
      title="Your appliances"
      intro="Add what you use. Typical power and hours are already filled in."
      back="/setup/solar"
      nextLabel="See my savings"
      onNext={next}
      busy={busy}
      aside={
        <div className="shrink-0 space-y-2 border-l-2 border-sun pl-4" aria-live="polite">
          <p className="figure text-[1.75rem] leading-none">{num(totals[season], 0)} units</p>
          <p className="text-sm text-ink-2">a month in {season}, from {home.appliances.length} {plural(home.appliances.length, "appliance")}</p>
          {check && check.match !== "none" && check.bill_months.length > 0 && (
            <div className="max-w-[17rem] space-y-1 pt-1">
              <Badge tone={check.match === "close" ? "good" : "warn"}>{MATCH_LABEL[check.match]}</Badge>
              <p className="text-[0.8125rem] leading-5 text-ink-2">
                About {num(check.estimated_units / check.bill_months.length, 0)} units a month from the grid{home.pv_kwp > 0 ? " after your solar" : ""}; your {season} bills show{" "}
                {num(check.billed_units / check.bill_months.length, 0)}.
                {check.match === "high" && " Some hours may be too long."}
                {check.match === "low" && " An appliance may be missing."}
              </p>
            </div>
          )}
        </div>
      }
    >
      <Section title="Add an appliance" description="Search in English or Roman Urdu, or pick from the whole list.">
        <Field label="Search" hint="e.g. “pankha”, “geezer”, “pani ki motor”">
          <div className="relative">
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type an appliance…" className="pl-10" type="search" autoComplete="off" />
          </div>
        </Field>
        {matches.length > 0 && (
          <ul className="divide-y divide-rule overflow-hidden rounded-md border border-rule bg-surface" aria-label="Matches">
            {matches.map((m) => (
              <li key={m.type_id}>
                <button type="button" onClick={() => add(m.type_id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2">
                  <span className="min-w-0">
                    <span className="font-medium">{m.name}</span>
                    {m.how !== "exact" && (
                      <span className="text-[0.8125rem] text-ink-3">
                        {" "}
                        matched “{m.matched}”{m.how === "typo" ? " (spelling)" : ""}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-accent">
                    <Icon name="plus" size={16} />
                    Add
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {searching && found.q === debounced && matches.length === 0 && <p className="text-sm text-ink-2">Nothing like that in the list. Pick the closest one below and change its power.</p>}
        {common.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Most homes have</p>
            <div className="flex flex-wrap gap-2">
              {common.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => add(t.id)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-rule bg-surface px-4 text-[0.9375rem] transition-colors hover:border-ink-3"
                >
                  <Icon name="plus" size={15} />
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <Disclosure summary={`The whole list (${meta?.appliances.length ?? 0})`}>
          <div className="flex flex-wrap gap-2">
            {(meta?.appliances ?? []).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => add(t.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rule bg-surface px-3 text-sm text-ink-2 transition-colors hover:border-ink-3 hover:text-ink"
              >
                <Icon name="plus" size={14} />
                {t.name}
              </button>
            ))}
          </div>
        </Disclosure>
      </Section>

      <Section title="Your list" description={home.appliances.length ? "Open one to change its power, hours and when it may run." : undefined}>
        {home.appliances.length === 0 ? (
          <Notice>Nothing added yet. Start with what runs every day: fans, lights, the fridge.</Notice>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule">
            {home.appliances.map((a, i) => (
              <ApplianceRow
                key={a.key}
                appliance={a}
                open={open.has(a.key)}
                onToggle={(isOpen) =>
                  setOpen((current) => {
                    const nextOpen = new Set(current);
                    if (isOpen) nextOpen.add(a.key);
                    else nextOpen.delete(a.key);
                    return nextOpen;
                  })
                }
                hasBackup={home.storage != null}
                onChange={(changed) => set({ appliances: home.appliances.map((x, j) => (j === i ? changed : x)) })}
                onRemove={() => set({ appliances: home.appliances.filter((_, j) => j !== i) })}
              />
            ))}
          </ul>
        )}
      </Section>

      {hasAc && (
        <Disclosure summary="AC comfort settings" className="border-y border-rule">
          <p className="pb-4 text-sm text-ink-2">Used when pre-cooling and when suggesting small cut-backs.</p>
          <div className="grid grid-cols-1 gap-5 pb-4 sm:grid-cols-3">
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
        </Disclosure>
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

export function AppliancesScreen() {
  return <RequireHome>{(home) => <Appliances home={home} />}</RequireHome>;
}
