"use client";

import { useCallback, useEffect, useState } from "react";
import { WhenReady } from "@/components/app/home-guard";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/feedback";
import { Checkbox, Field, Select, TextArea, TextInput } from "@/components/ui/field";
import { ErrorBox, Notice } from "@/components/ui/notice";
import { Badge, PageHeader, Section } from "@/components/ui/page";
import { DataTable } from "@/components/ui/table";
import { ApiError, api } from "@/lib/api/client";
import type { CrossCheckRow, DiffRow, Draft } from "@/lib/api/types";
import { cx } from "@/lib/cx";
import { useApp } from "@/lib/state/app-state";
import { KEYS } from "@/lib/state/storage";

const STEPS = [
  { key: "draft", label: "Draft", what: "Entered" },
  { key: "validated", label: "Validated", what: "Automatic checks pass" },
  { key: "verified", label: "Verified", what: "A second person checked every rate against the SRO" },
  { key: "published", label: "Published", what: "Used for bills" },
] as const;

const STATUS_TONE: Record<string, "neutral" | "accent" | "sun" | "good"> = { draft: "neutral", validated: "accent", verified: "sun", published: "good" };

function readToken(): string {
  try {
    return sessionStorage.getItem(KEYS.admin) ?? "";
  } catch {
    return "";
  }
}

function keepToken(token: string | null) {
  try {
    if (token) sessionStorage.setItem(KEYS.admin, token);
    else sessionStorage.removeItem(KEYS.admin);
  } catch {
    // storage blocked: the sign-in lasts until the page is left
  }
}

function Progress({ status }: { status: string }) {
  const at = STEPS.findIndex((s) => s.key === status);
  return (
    <ol className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4" aria-label="Steps to publish">
      {STEPS.map((s, i) => {
        const done = i <= at;
        return (
          <li key={s.key} aria-current={i === at ? "step" : undefined} className="space-y-2">
            <span aria-hidden className={cx("block h-1 rounded-full", done ? "bg-ink" : "bg-sunken")} />
            <span className={cx("block text-sm font-medium", done ? "text-ink" : "text-ink-3")}>{s.label}</span>
            <span className="block text-[0.8125rem] leading-5 text-ink-3">{s.what}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Workflow({ token, me, draft, onChange, onClose }: { token: string; me: string; draft: Draft; onChange: (d: Draft) => void; onClose: () => void }) {
  const { meta } = useApp();
  const confirm = useConfirm();
  const [seen, setSeen] = useState(draft);
  const [text, setText] = useState(() => JSON.stringify(draft.tariff, null, 2));
  const [checked, setChecked] = useState(false);
  const [against, setAgainst] = useState(meta?.tariffs[0]?.id ?? "");
  const [diff, setDiff] = useState<DiffRow[] | null>(null);
  const [sro, setSro] = useState("");
  const [cross, setCross] = useState<CrossCheckRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // A new copy of the draft from the server replaces the text being edited.
  if (seen !== draft) {
    setSeen(draft);
    setText(JSON.stringify(draft.tariff, null, 2));
  }

  const run = async (key: string, work: () => Promise<Draft | void>) => {
    setError(null);
    setBusy(key);
    try {
      const result = await work();
      if (result) onChange(result);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("save", async () => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new Error("That isn't valid JSON. Check for a missing comma or quote.");
      }
      return api.admin.edit(token, draft.id, parsed);
    });

  const publish = async () => {
    const ok = await confirm({
      title: `Publish ${draft.id}?`,
      body: `Bills will use it from ${String(draft.tariff.effective_from ?? "its start date")}. A published version can't be edited.`,
      confirm: "Publish",
    });
    if (ok) await run("publish", () => api.admin.publish(token, draft.id));
  };

  const editors = new Set([draft.created_by, ...draft.history.filter((h) => h.action === "edited").map((h) => h.by)]);
  const canVerify = draft.status === "validated" && !editors.has(me);
  const published = draft.status === "published";
  const dirty = text !== JSON.stringify(draft.tariff, null, 2);

  return (
    <Section
      title={draft.id}
      description={`${String(draft.tariff.name ?? "")}${draft.tariff.name ? ". " : ""}Created by ${draft.created_by}${draft.verified_by ? `, verified by ${draft.verified_by}` : ""}.`}
      aside={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-7">
        <Progress status={draft.status} />
        {draft.problems.length > 0 && (
          <Notice tone="critical" title="Validation found problems">
            <ul className="list-disc space-y-1 pl-5">
              {draft.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Notice>
        )}
        <Field label="Tariff (JSON)" hint="slabs, time-of-use rates, fixed charges and the source reference">
          <TextArea rows={16} value={text} onChange={(e) => setText(e.target.value)} disabled={published} spellCheck={false} className="font-mono text-[0.8125rem] leading-5" />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={published || !dirty} busy={busy === "save"}>
            Save changes
          </Button>
          <Button onClick={() => run("validate", () => api.admin.validate(token, draft.id))} disabled={published || dirty} busy={busy === "validate"}>
            Validate
          </Button>
          {dirty && <span className="text-sm text-warn-ink">Save the changes before validating.</span>}
        </div>
        {draft.status === "validated" && (
          <div className="space-y-3 border-t border-rule pt-6">
            <Checkbox checked={checked} onChange={setChecked} label="I checked every rate against the SRO itself" />
            {!canVerify && <p className="text-sm text-ink-3">Someone who didn&apos;t create or edit this draft has to verify it ({[...editors].join(", ")} can&apos;t).</p>}
            <Button onClick={() => run("verify", () => api.admin.verify(token, draft.id, checked))} disabled={!canVerify || !checked} busy={busy === "verify"}>
              Verify
            </Button>
          </div>
        )}
        {draft.status === "verified" && (
          <div className="border-t border-rule pt-6">
            <Button variant="primary" onClick={publish} busy={busy === "publish"}>
              Publish
            </Button>
          </div>
        )}
        {Boolean(error) && <ErrorBox error={error} />}

        <div className="border-t border-rule">
          <Disclosure summary="Compare with a version on file">
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Compare with" className="w-64">
                  <Select value={against} onChange={setAgainst} options={(meta?.tariffs ?? []).map((t) => ({ value: t.id, label: t.id }))} />
                </Field>
                <Button size="sm" busy={busy === "diff"} disabled={!against} onClick={() => run("diff", async () => setDiff(await api.admin.diff(token, draft.id, against)))}>
                  Show differences
                </Button>
              </div>
              {diff &&
                (diff.length === 0 ? (
                  <p className="text-sm text-ink-3">No differences.</p>
                ) : (
                  <DataTable
                    caption={`Differences between ${against} and ${draft.id}`}
                    columns={[
                      { key: "path", label: "Field", className: "font-mono text-[0.8125rem]" },
                      { key: "old", label: against, format: (v) => JSON.stringify(v) },
                      { key: "new", label: draft.id, format: (v) => JSON.stringify(v) },
                    ]}
                    rows={diff}
                    rowKey={(r) => r.path}
                  />
                ))}
            </div>
          </Disclosure>
          <Disclosure summary="Check the rates against the SRO's text">
            <div className="space-y-4">
              <p className="max-w-prose text-sm leading-6 text-ink-2">
                Paste the SRO&apos;s text. Each rate is looked for on the tariff rows (found with KMP string matching), so a mistyped number shows up as not found.
              </p>
              <Field label="SRO text">
                <TextArea rows={6} value={sro} onChange={(e) => setSro(e.target.value)} placeholder="Paste the SRO text here…" />
              </Field>
              <Button size="sm" busy={busy === "cross"} disabled={!sro.trim()} onClick={() => run("cross", async () => setCross(await api.admin.crossCheck(token, draft.id, sro)))}>
                Check
              </Button>
              {cross && (
                <DataTable
                  caption="Each rate, and where it was found in the SRO"
                  columns={[
                    { key: "field", label: "Rate" },
                    { key: "value", label: "Value", num: true },
                    { key: "found", label: "In the SRO", format: (v, row) => (v ? `Line ${row.lines.join(", ")}` : <Badge tone="bad">Not found</Badge>) },
                  ]}
                  rows={cross}
                  rowKey={(r) => r.field}
                />
              )}
            </div>
          </Disclosure>
          <Disclosure summary={`History (${draft.history.length})`} className="border-b border-rule">
            <ol className="space-y-2 text-sm leading-6">
              {draft.history.map((h, i) => (
                <li key={i} className="grid grid-cols-[10.5rem_minmax(0,1fr)] gap-3">
                  <span className="font-mono text-[0.8125rem] text-ink-3">{h.at.replace("T", " ").slice(0, 19)}</span>
                  <span>
                    {h.by} {h.action}
                    {h.note ? <span className="text-ink-3"> ({h.note})</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          </Disclosure>
        </div>
      </div>
    </Section>
  );
}

function NewDraft({ token, onCreated }: { token: string; onCreated: (d: Draft) => void }) {
  const { meta } = useApp();
  const [form, setForm] = useState({ base: meta?.tariffs[0]?.id ?? "", id: "", name: "", source_ref: "", source_url: "", notified_on: "", effective_from: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  const ready = form.id.trim() !== "" && form.effective_from !== "";
  const create = async () => {
    setError(null);
    setBusy(true);
    try {
      const tariff: Record<string, unknown> = { id: form.id.trim(), name: form.name.trim(), source_ref: form.source_ref.trim(), source_url: form.source_url.trim(), effective_from: form.effective_from };
      if (form.notified_on) tariff.notified_on = form.notified_on;
      onCreated(await api.admin.create(token, tariff, form.base || null));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="New tariff version" description="Usually copied from the version in force, then the rates a new SRO changes are edited.">
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void create();
        }}
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Copy from">
            <Select value={form.base} onChange={(base) => set({ base })} options={[{ value: "", label: "Nothing (start empty)" }, ...(meta?.tariffs ?? []).map((t) => ({ value: t.id, label: t.id }))]} />
          </Field>
          <Field label="New id" hint="for example CY2027-SRO123">
            <TextInput value={form.id} onChange={(e) => set({ id: e.target.value })} required />
          </Field>
          <Field label="Name">
            <TextInput value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="SRO reference">
            <TextInput value={form.source_ref} onChange={(e) => set({ source_ref: e.target.value })} placeholder="SRO 123(I)/2027" />
          </Field>
          <Field label="Link to the SRO">
            <TextInput type="url" value={form.source_url} onChange={(e) => set({ source_url: e.target.value })} placeholder="https://…" />
          </Field>
          <Field label="Notified on">
            <TextInput type="date" value={form.notified_on} onChange={(e) => set({ notified_on: e.target.value })} />
          </Field>
          <Field label="In effect from">
            <TextInput type="date" value={form.effective_from} onChange={(e) => set({ effective_from: e.target.value })} required />
          </Field>
        </div>
        <Button type="submit" variant="primary" disabled={!ready} busy={busy}>
          Create draft
        </Button>
        {Boolean(error) && <ErrorBox error={error} />}
      </form>
    </Section>
  );
}

function SignIn({ error, onSignIn, onRetry }: { error: unknown; onSignIn: (token: string) => void; onRetry?: () => void }) {
  const [input, setInput] = useState("");
  return (
    <div className="space-y-10">
      <PageHeader title="Tariff admin" intro="For the people who enter new tariffs. Two different people must sign off before a tariff is used for bills." />
      <form
        className="max-w-md space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim()) return;
          onSignIn(input.trim());
          setInput("");
        }}
      >
        <Field label="Admin token" hint="from ADMIN_TOKENS, or local_data/admin_tokens.json on the server">
          <TextInput type="password" autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" disabled={!input.trim()}>
          Sign in
        </Button>
        {Boolean(error) && <ErrorBox error={error} onRetry={onRetry} />}
      </form>
    </div>
  );
}

function AdminBody() {
  const [token, setToken] = useState(readToken);
  const [me, setMe] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  const signOut = useCallback(() => {
    keepToken(null);
    setToken("");
    setMe(null);
    setDrafts(null);
    setSelected(null);
  }, []);

  useEffect(() => {
    if (!token) return;
    let live = true;
    api.admin.me(token).then(
      (r) => {
        if (!live) return;
        setMe(r.name);
        api.admin.drafts(token).then(
          (d) => live && setDrafts(d),
          (e) => live && setError(e),
        );
      },
      (e) => {
        if (!live) return;
        setError(e);
        // Only a refused token is forgotten; a planner that can't be reached keeps it for a retry.
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) signOut();
      },
    );
    return () => {
      live = false;
    };
  }, [token, attempt, signOut]);

  if (!token || (!me && error)) {
    return (
      <SignIn
        error={error}
        onSignIn={(t) => {
          setError(null);
          keepToken(t);
          setToken(t);
          setAttempt((n) => n + 1);
        }}
        onRetry={
          token
            ? () => {
                setError(null);
                setAttempt((n) => n + 1);
              }
            : undefined
        }
      />
    );
  }
  if (!me) return <Loading text="Signing in…" className="py-24" />;

  const draft = drafts?.find((d) => d.id === selected) ?? null;
  return (
    <div className="space-y-12">
      <PageHeader
        eyebrow={`Signed in as ${me}`}
        title="Tariff admin"
        intro="Draft, validate, verify, publish. The person who verifies a version can't be one who entered it."
        actions={
          <Button size="sm" onClick={signOut}>
            Sign out
          </Button>
        }
      />
      {Boolean(error) && <ErrorBox error={error} />}
      <Section title="Drafts">
        {!drafts ? (
          <Loading text="Loading drafts…" className="py-8" />
        ) : drafts.length === 0 ? (
          <p className="text-[0.9375rem] text-ink-3">No drafts yet.</p>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule">
            {drafts.map((d) => (
              <li key={d.id} className={cx("flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5 sm:px-2", d.id === selected && "bg-surface-2")}>
                <div className="min-w-0 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[0.9375rem] font-medium">{d.id}</span>
                    <Badge tone={STATUS_TONE[d.status] ?? "neutral"}>{d.status}</Badge>
                  </p>
                  <p className="text-sm text-ink-3">
                    Created by {d.created_by}
                    {d.verified_by ? `, verified by ${d.verified_by}` : ""}
                  </p>
                </div>
                <Button size="sm" variant={d.id === selected ? "quiet" : "secondary"} onClick={() => setSelected(d.id)} disabled={d.id === selected}>
                  {d.id === selected ? "Open below" : "Open"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {draft ? (
        <Workflow token={token} me={me} draft={draft} onChange={(d) => setDrafts((all) => (all ?? []).map((x) => (x.id === d.id ? d : x)))} onClose={() => setSelected(null)} />
      ) : (
        <NewDraft
          token={token}
          onCreated={(d) => {
            setDrafts((all) => [...(all ?? []), d]);
            setSelected(d.id);
          }}
        />
      )}
    </div>
  );
}

export function AdminScreen() {
  return (
    <WhenReady>
      <AdminBody />
    </WhenReady>
  );
}
