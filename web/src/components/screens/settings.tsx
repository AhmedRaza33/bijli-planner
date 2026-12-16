"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { WhenReady } from "@/components/app/home-guard";
import { BillImport } from "@/components/bill-reading/bill-import";
import { Button, ButtonLink, TextLink } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Disclosure } from "@/components/ui/disclosure";
import { Skeleton } from "@/components/ui/feedback";
import { Field, Segmented, Select } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { Footnote, PageHeader, Section } from "@/components/ui/page";
import { DataTable } from "@/components/ui/table";
import { api } from "@/lib/api/client";
import type { SavedHome, SavedRun } from "@/lib/api/types";
import type { LastBill } from "@/lib/domain/bill-reading/values";
import { MONTHS_SHORT, monthYear, num, rs } from "@/lib/domain/format";
import { householdFromFile } from "@/lib/domain/household";
import { useReplaceHome } from "@/components/app/replace-home";
import { useApp, type ThemeChoice } from "@/lib/state/app-state";
import { KEYS, downloadJson, homeFileName, load } from "@/lib/state/storage";

const STEPS: { href: string; label: string; hint: (h: NonNullable<ReturnType<typeof useApp>["household"]>) => string }[] = [
  { href: "/setup/connection", label: "Connection", hint: (h) => `${h.utility}, ${num(h.sanctioned_load_kw)} kW, ${h.city}` },
  { href: "/setup/solar", label: "Solar and backup", hint: (h) => [h.pv_kwp > 0 ? `${num(h.pv_kwp)} kW of panels` : "No panels", h.storage ? `${num(h.storage.capacity_kwh)} kWh battery` : "no battery"].join(", ") },
  { href: "/setup/appliances", label: "Appliances", hint: (h) => `${h.appliances.length} on the list` },
  { href: "/setup/bills", label: "Past bills", hint: (h) => (h.bills.length ? `${h.bills.length} month${h.bills.length === 1 ? "" : "s"}` : "None yet") },
];

function when(iso: string) {
  return iso.replace("T", " ").slice(0, 16);
}

function LastBillLine() {
  // Only rendered in the browser (inside WhenReady), so storage can be read straight away. A bill
  // confirmed here changes the home in the same step, so the line is read again when the home changes.
  const { household } = useApp();
  const [seen, setSeen] = useState(household);
  const [last, setLast] = useState(() => load<LastBill | null>(KEYS.lastBill, null));
  if (seen !== household) {
    setSeen(household);
    setLast(load<LastBill | null>(KEYS.lastBill, null));
  }
  if (!last) return null;
  const v = last.values;
  const parts = [v.disco, v.billMonth && monthYear(v.billMonth.year, v.billMonth.month), v.units != null && `${num(v.units, 0)} units`, v.payable != null && `${rs(v.payable)} payable`].filter(Boolean);
  return (
    <p className="flex items-start gap-2 text-sm leading-6 text-ink-2">
      <Icon name="file" size={16} className="mt-1 shrink-0 text-ink-3" />
      <span>
        Last bill read: {parts.join(", ")}. Confirmed {when(last.savedAt).slice(0, 10)}.
      </span>
    </p>
  );
}

function HomeSection() {
  const { household, replaceHousehold } = useApp();
  const router = useRouter();
  const confirm = useConfirm();
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  if (!household) {
    return (
      <Section title="Your home" description="Kept in this browser.">
        <div className="space-y-4">
          <p className="text-[0.9375rem] text-ink-2">There&apos;s no home in this browser yet.</p>
          <div className="flex flex-wrap gap-3">
            <ButtonLink href="/start" variant="primary">
              Get started
            </ButtonLink>
            <Button onClick={() => fileInput.current?.click()}>Open a file</Button>
          </div>
          <FileInput inputRef={fileInput} onError={setFileError} />
          {fileError && <FileError message={fileError} />}
        </div>
      </Section>
    );
  }

  const startOver = async () => {
    const ok = await confirm({
      title: "Start over?",
      body: `“${household.name}” is removed from this browser. To keep it, download it as a file or save it to the server first.`,
      confirm: "Remove it",
      danger: true,
    });
    if (!ok) return;
    replaceHousehold(null, false);
    router.push("/");
  };

  return (
    <Section title="Your home" description="Kept in this browser. Change any step, or move the home to another browser as a file.">
      <div className="space-y-6">
        <div className="space-y-1">
          <h3 className="text-[1.375rem] leading-7">{household.name}</h3>
          <LastBillLine />
        </div>
        <ul className="divide-y divide-rule border-y border-rule">
          {STEPS.map((s) => (
            <li key={s.href}>
              <Link href={s.href} className="group flex items-center justify-between gap-4 py-3.5 transition-colors hover:bg-surface-2 sm:px-2">
                <span className="min-w-0">
                  <span className="block font-medium group-hover:text-accent">{s.label}</span>
                  <span className="block truncate text-sm text-ink-3">{s.hint(household)}</span>
                </span>
                <Icon name="chevronRight" size={18} className="shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
        <Disclosure summary="Update from a new bill" className="border-b border-rule">
          <BillImport mode="update-home" />
        </Disclosure>
        <div className="flex flex-wrap gap-3">
          <Button size="sm" onClick={() => downloadJson(homeFileName(household.name), household)}>
            <Icon name="download" size={16} />
            Download as a file
          </Button>
          <Button size="sm" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" size={16} />
            Open a file
          </Button>
          <Button size="sm" variant="danger" onClick={startOver}>
            Start over
          </Button>
        </div>
        <FileInput inputRef={fileInput} onError={setFileError} />
        {fileError && <FileError message={fileError} />}
      </div>
    </Section>
  );
}

function FileInput({ inputRef, onError }: { inputRef: RefObject<HTMLInputElement | null>; onError: (message: string | null) => void }) {
  const replaceHome = useReplaceHome();
  const open = async (file: File) => {
    onError(null);
    try {
      const home = householdFromFile(JSON.parse(await file.text()));
      const { problems } = await api.check(home);
      if (problems.length) {
        onError(problems.join(" "));
        return;
      }
      await replaceHome(home, { finished: true, to: "/plan" });
    } catch (e) {
      onError(e instanceof SyntaxError ? "That file isn't a home saved from this site." : e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <input
      ref={inputRef}
      type="file"
      accept="application/json,.json"
      hidden
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void open(file);
      }}
    />
  );
}

function FileError({ message }: { message: string }) {
  return (
    <Notice tone="critical" title="Couldn't open that file">
      {message}
    </Notice>
  );
}

function PlannerSection() {
  const { settings, updateSettings, meta } = useApp();
  const methods = Object.entries(meta?.methods ?? {}).filter(([k]) => k !== "brute_force");
  const ownSlow = settings.method === "simplex" || settings.method === "bnb";
  return (
    <Section title="Planner" description="How each day's plan is worked out.">
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Method">
            {methods.length ? (
              <Select
                value={settings.method}
                onChange={(method) => updateSettings({ method, ...(method === "simplex" || method === "bnb" ? { slotMinutes: 60 } : {}) })}
                options={methods.map(([k, m]) => ({ value: k, label: `${m.label}${m.exact ? ", exact" : ""}` }))}
              />
            ) : (
              <Skeleton className="h-11" />
            )}
          </Field>
          <Field label="Slot length" hint="shorter is more precise, and slower" as="div">
            <Segmented
              label="Slot length"
              value={settings.slotMinutes}
              onChange={(slotMinutes) => updateSettings({ slotMinutes })}
              options={(meta?.slot_choices ?? [60, 30, 15]).filter((m) => !ownSlow || m === 60).map((m) => ({ value: m, label: `${m} min` }))}
            />
          </Field>
        </div>
        <Footnote>
          MILP is the default: it finds the cheapest plan that keeps every rule. The others are here to compare (see <TextLink href="/algorithms">Algorithms</TextLink>); the site&apos;s own simplex and
          branch and bound are teaching versions and need one-hour slots.
        </Footnote>
      </div>
    </Section>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useApp();
  return (
    <Section title="Appearance">
      <Field label="Theme" as="div" className="max-w-md">
        <Segmented<ThemeChoice>
          label="Theme"
          value={theme}
          onChange={setTheme}
          options={[
            { value: "system", label: "Like my device" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </Field>
    </Section>
  );
}

function SavedHomes() {
  const { household, settings } = useApp();
  const confirm = useConfirm();
  const replaceHome = useReplaceHome();
  const [homes, setHomes] = useState<SavedHome[] | null>(null);
  const [runs, setRuns] = useState<{ id: number; name: string; runs: SavedRun[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => api.homes.list().then(setHomes, setError);
  useEffect(() => {
    let live = true;
    api.homes.list().then(
      (list) => live && setHomes(list),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, []);

  /** Runs one action on a saved home; an action that returns false was called off, so says nothing. */
  const act = async (key: string, work: () => Promise<unknown>, done: string) => {
    setError(null);
    setMessage(null);
    setBusy(key);
    try {
      if ((await work()) === false) return;
      setMessage(done);
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const small = (key: string, label: ReactNode, onClick: () => void, variant: "secondary" | "danger" = "secondary") => (
    <Button size="sm" variant={variant} onClick={onClick} busy={busy === key}>
      {label}
    </Button>
  );

  return (
    <Section title="Saved on the planner's server" description="Homes are kept in this browser already. Saving here also keeps them in the planner's database, with a history of plans, under a random id only this browser knows.">
      <div className="space-y-5">
        {household && (
          <Button onClick={() => act("save", () => api.homes.save(household), `Saved “${household.name}”.`)} busy={busy === "save"} className="max-w-full">
            <span className="min-w-0 truncate">Save “{household.name}”</span>
          </Button>
        )}
        {message && <Notice tone="good">{message}</Notice>}
        {Boolean(error) && <ErrorBox error={error} />}
        {!homes && !error && <Skeleton className="h-24" />}
        {homes && homes.length === 0 && <p className="text-sm text-ink-3">Nothing saved yet.</p>}
        {homes && homes.length > 0 && (
          <ul className="divide-y divide-rule border-y border-rule">
            {homes.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3.5">
                <div className="min-w-0">
                  <p className="font-medium">{h.name}</p>
                  <p className="text-sm text-ink-3">
                    {h.city}, saved {when(h.updated_at)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {small(`open:${h.id}`, "Open", () => act(`open:${h.id}`, async () => replaceHome(await api.homes.load(h.id), { finished: true }), `Opened “${h.name}”. Its plan is on the Plan page.`))}
                  {small(`run:${h.id}`, "Save today's plan", () =>
                    act(
                      `run:${h.id}`,
                      async () => {
                        await api.homes.saveRun(h.id, settings);
                        setRuns({ id: h.id, name: h.name, runs: await api.homes.runs(h.id) });
                      },
                      "Plan added to its history.",
                    ),
                  )}
                  {small(`history:${h.id}`, "History", () => act(`history:${h.id}`, async () => setRuns({ id: h.id, name: h.name, runs: await api.homes.runs(h.id) }), "History loaded."))}
                  {small(
                    `delete:${h.id}`,
                    "Delete",
                    async () => {
                      const ok = await confirm({ title: `Delete “${h.name}”?`, body: "It and its plan history are removed from the server. The copy in this browser stays.", confirm: "Delete", danger: true });
                      if (ok)
                        await act(
                          `delete:${h.id}`,
                          async () => {
                            await api.homes.remove(h.id);
                            setRuns((r) => (r?.id === h.id ? null : r));
                          },
                          `Deleted “${h.name}” from the server.`,
                        );
                    },
                    "danger",
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {runs && (
          <div className="space-y-3">
            <h3 className="text-lg leading-7">Plan history: {runs.name}</h3>
            {runs.runs.length === 0 ? (
              <p className="text-sm text-ink-3">No plans saved for this home yet.</p>
            ) : (
              <DataTable
                caption={`Plans saved for ${runs.name}`}
                columns={[
                  { key: "created_at", label: "Saved", format: (v) => when(String(v)) },
                  { key: "month", label: "Month", format: (v, row) => `${MONTHS_SHORT[(v as number) - 1]} ${row.year}` },
                  { key: "algorithm", label: "Method" },
                  { key: "tariff_version_id", label: "Tariff" },
                  { key: "bill_habits", label: "Bill, usual", num: true, format: (v) => rs(v as number) },
                  { key: "bill_plan", label: "Bill, plan", num: true, format: (v) => rs(v as number) },
                  { key: "solve_ms", label: "ms", num: true, format: (v) => num(v as number, 0) },
                ]}
                rows={runs.runs}
                rowKey={(r) => r.id}
              />
            )}
          </div>
        )}
      </div>
    </Section>
  );
}

function SourcesSection() {
  const { meta } = useApp();
  return (
    <Section id="sources" title="Sources and assumptions" description="Only verified tariff versions are used for bills. Each shows where its numbers come from.">
      <div className="space-y-10">
        <div className="space-y-3">
          <h3 className="text-lg leading-7">Tariffs on file</h3>
          {meta ? (
            <DataTable
              caption="Tariff versions on file"
              columns={[
                { key: "id", label: "Version" },
                { key: "source_ref", label: "Source", format: (v, row) => <TextLink href={row.source_url}>{String(v)}</TextLink> },
                { key: "effective_from", label: "In effect from" },
                { key: "effective_to", label: "Until", format: (v) => (v ? String(v) : "Until replaced") },
                { key: "status", label: "Status" },
              ]}
              rows={meta.tariffs}
              rowKey={(r) => r.id}
            />
          ) : (
            <Skeleton className="h-28" />
          )}
        </div>
        <div className="space-y-3">
          <h3 className="text-lg leading-7">Data sources</h3>
          <ul className="space-y-2 text-[0.9375rem] leading-6">
            {(meta?.sources ?? []).map((s) => (
              <li key={s.what}>
                <span className="font-medium">{s.what}:</span> <TextLink href={s.url}>{s.ref}</TextLink>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-3">
          <h3 className="text-lg leading-7">Assumptions</h3>
          <p className="text-sm text-ink-2">Where something had to be assumed, it is listed here so you can check it.</p>
          <ul className="divide-y divide-rule border-y border-rule">
            {(meta?.assumptions ?? []).map((a) => (
              <li key={a.code} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3 py-3 text-[0.9375rem] leading-6">
                <span className="font-mono text-sm text-ink-3">{a.code}</span>
                <span>{a.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <Notice title="Estimates, not meter readings">{meta?.estimate_notice ?? "Results are estimates unless real-time meter data is available."}</Notice>
      </div>
    </Section>
  );
}

function SettingsBody() {
  // Arriving at /settings#sources from a link elsewhere: the section exists only after hydration.
  useEffect(() => {
    if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="space-y-12">
      <PageHeader title="Settings and sources" intro="Your home, how the planner works, and where every number comes from." />
      <HomeSection />
      <PlannerSection />
      <AppearanceSection />
      <SavedHomes />
      <SourcesSection />
      <Section title="More">
        <ul className="divide-y divide-rule border-y border-rule">
          {[
            { href: "/quick-bill", label: "Quick bill check", hint: "Any bill, worked out line by line" },
            { href: "/algorithms", label: "How it works", hint: "The algorithms, compared on real problems" },
            { href: "/admin", label: "Tariff admin", hint: "For entering a newly notified tariff" },
          ].map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="group flex items-center justify-between gap-4 py-3.5 transition-colors hover:bg-surface-2 sm:px-2">
                <span>
                  <span className="block font-medium group-hover:text-accent">{l.label}</span>
                  <span className="block text-sm text-ink-3">{l.hint}</span>
                </span>
                <Icon name="chevronRight" size={18} className="shrink-0 text-ink-3" />
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

export function SettingsScreen() {
  return (
    <WhenReady>
      <SettingsBody />
    </WhenReady>
  );
}
