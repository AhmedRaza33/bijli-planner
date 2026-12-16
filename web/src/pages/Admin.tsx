import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { DataTable } from "../components/charts";
import { Card, ErrorBox, Field, Notice, Select } from "../components/ui";
import { useApp } from "../state";
import type { Draft } from "../types";

const STEPS = ["draft", "validated", "verified", "published"];

function Workflow({ token, me, draft, onChange }: { token: string; me: string; draft: Draft; onChange: (d: Draft) => void }) {
  const { meta } = useApp();
  const [text, setText] = useState(JSON.stringify(draft.tariff, null, 2));
  const [checked, setChecked] = useState(false);
  const [against, setAgainst] = useState(meta?.tariffs[0]?.id ?? "");
  const [diff, setDiff] = useState<{ path: string; old: unknown; new: unknown }[] | null>(null);
  const [sro, setSro] = useState("");
  const [cross, setCross] = useState<{ field: string; value: number; lines: number[]; found: boolean }[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => setText(JSON.stringify(draft.tariff, null, 2)), [draft]);

  const run = async (work: () => Promise<Draft | void>) => {
    setError(null);
    try {
      const result = await work();
      if (result) onChange(result);
    } catch (e) {
      setError(e);
    }
  };

  const save = () =>
    run(async () => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error("That isn't valid JSON.");
      }
      return api.admin.edit(token, draft.id, parsed);
    });

  const editors = new Set([draft.created_by, ...draft.history.filter((h) => h.action === "edited").map((h) => h.by)]);
  const canVerify = draft.status === "validated" && !editors.has(me);

  return (
    <Card title={draft.id} subtitle={`${String(draft.tariff.name ?? "")} — created by ${draft.created_by}${draft.verified_by ? `, verified by ${draft.verified_by}` : ""}`}>
      <div className="stack">
        <div className="steps" aria-label={`Status: ${draft.status}`}>
          {STEPS.map((s, i) => (
            <span key={s} className={STEPS.indexOf(draft.status) >= i ? "on" : ""} title={s} />
          ))}
        </div>
        <p className="small">
          Status: <strong>{draft.status}</strong>. Draft → validate (automatic checks) → verify (a second person checks every number against the SRO) → publish.
        </p>
        {draft.problems.length > 0 && (
          <Notice tone="critical" title="Validation found problems">
            <ul>
              {draft.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Notice>
        )}
        <Field label="Tariff (JSON)" hint="slabs, TOU rates, fixed charges and the source reference">
          <textarea className="input" rows={14} value={text} onChange={(e) => setText(e.target.value)} disabled={draft.status === "published"} spellCheck={false} />
        </Field>
        <div className="row">
          <button className="btn" onClick={save} disabled={draft.status === "published"}>
            Save changes
          </button>
          <button className="btn" onClick={() => run(() => api.admin.validate(token, draft.id))} disabled={draft.status === "published"}>
            Validate
          </button>
        </div>
        {draft.status === "validated" && (
          <div className="stack-sm">
            <label className="check">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I checked every rate against the SRO itself
            </label>
            {!canVerify && <p className="small muted">Someone who didn't create or edit this draft has to verify it ({[...editors].join(", ")} can't).</p>}
            <div>
              <button className="btn" onClick={() => run(() => api.admin.verify(token, draft.id, checked))} disabled={!canVerify || !checked}>
                Verify
              </button>
            </div>
          </div>
        )}
        {draft.status === "verified" && (
          <div>
            <button className="btn primary" onClick={() => window.confirm(`Publish ${draft.id}? Bills will use it from ${String(draft.tariff.effective_from)}.`) && run(() => api.admin.publish(token, draft.id))}>
              Publish
            </button>
          </div>
        )}
        {Boolean(error) && <ErrorBox error={error} />}

        <details className="why">
          <summary>Compare with a version on file</summary>
          <div className="row" style={{ marginTop: 8 }}>
            <Select value={against} onChange={setAgainst} options={(meta?.tariffs ?? []).map((t) => ({ value: t.id, label: t.id }))} label="Compare with" />
            <button className="btn small" onClick={() => api.admin.diff(token, draft.id, against).then(setDiff, setError)}>
              Show differences
            </button>
          </div>
          {diff && (
            <div style={{ marginTop: 8 }}>
              <DataTable
                columns={[
                  { key: "path", label: "Field" },
                  { key: "old", label: against, format: (v) => JSON.stringify(v) },
                  { key: "new", label: draft.id, format: (v) => JSON.stringify(v) },
                ]}
                rows={diff}
              />
            </div>
          )}
        </details>

        <details className="why">
          <summary>Check the rates against the SRO's text</summary>
          <p className="small muted" style={{ marginTop: 8 }}>
            Paste the SRO's text. Each rate is looked for on the tariff rows (found with KMP string matching), so a mistyped number shows up as not found.
          </p>
          <textarea className="input" rows={6} value={sro} onChange={(e) => setSro(e.target.value)} placeholder="Paste the SRO text here…" />
          <div style={{ marginTop: 8 }}>
            <button className="btn small" onClick={() => api.admin.crossCheck(token, draft.id, sro).then(setCross, setError)} disabled={!sro.trim()}>
              Check
            </button>
          </div>
          {cross && (
            <div style={{ marginTop: 8 }}>
              <DataTable
                columns={[
                  { key: "field", label: "Rate" },
                  { key: "value", label: "Value", num: true },
                  { key: "found", label: "In the SRO", format: (v, row) => (v ? `line ${(row.lines as number[]).join(", ")}` : "NOT FOUND") },
                ]}
                rows={cross}
              />
            </div>
          )}
        </details>

        <details className="why">
          <summary>History</summary>
          <ul className="plain small">
            {draft.history.map((h, i) => (
              <li key={i}>
                {h.at.replace("T", " ").slice(0, 19)} — {h.by} {h.action}
                {h.note ? ` (${h.note})` : ""}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </Card>
  );
}

function NewDraft({ token, onCreated }: { token: string; onCreated: (d: Draft) => void }) {
  const { meta } = useApp();
  const [form, setForm] = useState({ base: meta?.tariffs[0]?.id ?? "", id: "", name: "", source_ref: "", source_url: "", notified_on: "", effective_from: "" });
  const [error, setError] = useState<unknown>(null);
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  const create = async () => {
    setError(null);
    try {
      const tariff: Record<string, unknown> = { id: form.id, name: form.name, source_ref: form.source_ref, source_url: form.source_url, effective_from: form.effective_from };
      if (form.notified_on) tariff.notified_on = form.notified_on;
      onCreated(await api.admin.create(token, tariff, form.base || null));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title="New tariff version" subtitle="Usually copied from the version in force, then the rates a new SRO changes are edited.">
      <div className="grid-2">
        <Field label="Copy from">
          <Select value={form.base} onChange={(base) => set({ base })} options={[{ value: "", label: "Nothing (start empty)" }, ...(meta?.tariffs ?? []).map((t) => ({ value: t.id, label: t.id }))]} />
        </Field>
        <Field label="New id" hint="e.g. CY2027-SRO123">
          <input className="input" value={form.id} onChange={(e) => set({ id: e.target.value })} />
        </Field>
        <Field label="Name">
          <input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="SRO reference">
          <input className="input" value={form.source_ref} onChange={(e) => set({ source_ref: e.target.value })} placeholder="SRO 123(I)/2027" />
        </Field>
        <Field label="Link to the SRO">
          <input className="input" value={form.source_url} onChange={(e) => set({ source_url: e.target.value })} placeholder="https://…" />
        </Field>
        <Field label="Notified on">
          <input className="input" type="date" value={form.notified_on} onChange={(e) => set({ notified_on: e.target.value })} />
        </Field>
        <Field label="In effect from">
          <input className="input" type="date" value={form.effective_from} onChange={(e) => set({ effective_from: e.target.value })} />
        </Field>
      </div>
      <div style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={create} disabled={!form.id || !form.effective_from}>
          Create draft
        </button>
      </div>
      {Boolean(error) && (
        <div style={{ marginTop: 8 }}>
          <ErrorBox error={error} />
        </div>
      )}
    </Card>
  );
}

export default function Admin() {
  const [token, setToken] = useState(() => sessionStorage.getItem("bijli.admin") ?? "");
  const [input, setInput] = useState("");
  const [me, setMe] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const refresh = useCallback(() => {
    if (!token) return;
    api.admin.me(token).then(
      (r) => {
        setMe(r.name);
        api.admin.drafts(token).then(setDrafts, setError);
      },
      (e) => {
        setMe(null);
        setError(e);
        sessionStorage.removeItem("bijli.admin");
        setToken("");
      },
    );
  }, [token]);

  useEffect(refresh, [refresh]);

  if (!token || !me) {
    return (
      <div className="stack">
        <div className="page-head">
          <h1>Tariff admin</h1>
          <p className="muted">For the people who enter new tariffs. Two different people must sign off before a tariff is used for bills.</p>
        </div>
        <Card title="Sign in with your admin token">
          <form
            className="stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (!input.trim()) return;
              setError(null);
              sessionStorage.setItem("bijli.admin", input.trim());
              setToken(input.trim());
              setInput("");
            }}
          >
            <Field label="Token" hint="from ADMIN_TOKENS, or local_data/admin_tokens.json on the server">
              <input className="input" type="password" autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} />
            </Field>
            <div>
              <button type="submit" className="btn primary" disabled={!input.trim()}>
                Sign in
              </button>
            </div>
            {Boolean(error) && <ErrorBox error={error} />}
          </form>
        </Card>
      </div>
    );
  }

  const draft = drafts.find((d) => d.id === selected) ?? null;
  return (
    <div className="stack">
      <div className="page-head">
        <div className="row between">
          <h1>Tariff admin</h1>
          <button
            className="btn small"
            onClick={() => {
              sessionStorage.removeItem("bijli.admin");
              setToken("");
              setMe(null);
            }}
          >
            Sign out {me}
          </button>
        </div>
      </div>
      {Boolean(error) && <ErrorBox error={error} />}
      <Card title="Drafts">
        {drafts.length === 0 ? (
          <p className="muted">No drafts yet.</p>
        ) : (
          <DataTable
            columns={[
              { key: "id", label: "Version" },
              { key: "status", label: "Status" },
              { key: "created_by", label: "Created by" },
              { key: "verified_by", label: "Verified by" },
              {
                key: "open",
                label: "",
                format: (_, row) => (
                  <button className="btn small" onClick={() => setSelected(row.id as string)}>
                    Open
                  </button>
                ),
              },
            ]}
            rows={drafts as unknown as Record<string, unknown>[]}
          />
        )}
      </Card>
      {draft ? (
        <Workflow
          token={token}
          me={me}
          draft={draft}
          onChange={(d) => {
            setDrafts((all) => all.map((x) => (x.id === d.id ? d : x)));
          }}
        />
      ) : (
        <NewDraft
          token={token}
          onCreated={(d) => {
            setDrafts((all) => [...all, d]);
            setSelected(d.id);
          }}
        />
      )}
    </div>
  );
}
