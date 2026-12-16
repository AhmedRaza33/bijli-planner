import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, type SavedHome, type SavedRun } from "../api";
import { DataTable } from "../components/charts";
import { Card, ErrorBox, Field, Notice, Segmented, Select } from "../components/ui";
import { MONTHS_SHORT, downloadJson, newHousehold, num, rs } from "../lib";
import { useApp, type ThemeChoice } from "../state";
import type { Household } from "../types";

function SavedHomes() {
  const { household, setHousehold, settings } = useApp();
  const [homes, setHomes] = useState<SavedHome[] | null>(null);
  const [runs, setRuns] = useState<{ id: number; runs: SavedRun[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const refresh = () => api.homes.list().then(setHomes, setError);
  useEffect(() => {
    refresh();
  }, []);

  const act = async (work: () => Promise<unknown>, done: string) => {
    setError(null);
    try {
      await work();
      setMessage(done);
      await refresh();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <Card
      title="Saved on this computer's server"
      subtitle="Homes are kept in this browser already. Saving here also keeps them in the planner's database, with a history of plans, under a random id only this browser knows."
    >
      <div className="stack-sm">
        {household && (
          <div className="row">
            <button className="btn" onClick={() => act(() => api.homes.save(household), `Saved “${household.name}”.`)}>
              Save {household.name}
            </button>
          </div>
        )}
        {message && <Notice tone="good">{message}</Notice>}
        {Boolean(error) && <ErrorBox error={error} />}
        {homes && homes.length === 0 && <p className="muted small">Nothing saved yet.</p>}
        {homes && homes.length > 0 && (
          <DataTable
            columns={[
              { key: "name", label: "Home" },
              { key: "updated_at", label: "Saved", format: (v) => String(v).replace("T", " ") },
              {
                key: "id",
                label: "",
                format: (v, row) => (
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <button className="btn small" onClick={() => act(async () => setHousehold(await api.homes.load(v as number)), `Opened “${row.name}”.`)}>
                      Open
                    </button>
                    <button
                      className="btn small"
                      onClick={() =>
                        act(async () => {
                          await api.homes.saveRun(v as number, settings);
                          setRuns({ id: v as number, runs: await api.homes.runs(v as number) });
                        }, "Plan added to its history.")
                      }
                    >
                      Save today's plan
                    </button>
                    <button className="btn small" onClick={() => act(async () => setRuns({ id: v as number, runs: await api.homes.runs(v as number) }), "History loaded.")}>
                      History
                    </button>
                    <button
                      className="btn small danger"
                      onClick={() => window.confirm(`Delete “${row.name}” and its history from the server?`) && act(() => api.homes.remove(v as number), "Deleted.")}
                    >
                      Delete
                    </button>
                  </div>
                ),
              },
            ]}
            rows={homes as unknown as Record<string, unknown>[]}
          />
        )}
        {runs && (
          <div className="stack-sm">
            <h3>Plan history</h3>
            {runs.runs.length === 0 ? (
              <p className="muted small">No plans saved for this home yet.</p>
            ) : (
              <DataTable
                columns={[
                  { key: "created_at", label: "Saved", format: (v) => String(v).replace("T", " ") },
                  { key: "month", label: "Month", format: (v, row) => `${MONTHS_SHORT[(v as number) - 1]} ${row.year}` },
                  { key: "algorithm", label: "Method" },
                  { key: "tariff_version_id", label: "Tariff" },
                  { key: "bill_habits", label: "Bill, usual", num: true, format: (v) => rs(v as number) },
                  { key: "bill_plan", label: "Bill, plan", num: true, format: (v) => rs(v as number) },
                  { key: "solve_ms", label: "ms", num: true, format: (v) => num(v as number, 0) },
                ]}
                rows={runs.runs as unknown as Record<string, unknown>[]}
              />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  const { household, setHousehold, setSetupDone, settings, updateSettings, theme, setTheme, meta } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [location.hash]);

  const methods = Object.entries(meta?.methods ?? {}).filter(([k]) => k !== "brute_force");
  const ownSlow = settings.method === "simplex" || settings.method === "bnb";

  const importFile = async (file: File) => {
    setFileError(null);
    try {
      const home = { ...newHousehold(), ...(JSON.parse(await file.text()) as Partial<Household>) };
      const { problems } = await api.check(home);
      if (problems.length) {
        setFileError(problems.join(" "));
        return;
      }
      setHousehold(home);
      setSetupDone(true);
      navigate("/plan");
    } catch (e) {
      setFileError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Settings and sources</h1>
      </div>

      {household && (
        <Card title={household.name} subtitle={`${household.city}, ${household.utility}, ${household.sanctioned_load_kw} kW sanctioned load`}>
          <div className="row">
            <Link className="btn small" to="/setup/connection">
              Connection
            </Link>
            <Link className="btn small" to="/setup/solar">
              Solar and backup
            </Link>
            <Link className="btn small" to="/setup/appliances">
              Appliances
            </Link>
            <Link className="btn small" to="/setup/bills">
              Past bills
            </Link>
          </div>
          <hr className="sep" style={{ margin: "12px 0" }} />
          <div className="row">
            <button className="btn small" onClick={() => downloadJson(`${household.name.replace(/[^\w-]+/g, "_")}.json`, household)}>
              Download as a file
            </button>
            <button className="btn small" onClick={() => fileInput.current?.click()}>
              Open a file
            </button>
            <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
            <button
              className="btn small danger"
              onClick={() => {
                if (!window.confirm("Remove this home from this browser and start again?")) return;
                setHousehold(null);
                setSetupDone(false);
                navigate("/");
              }}
            >
              Start over
            </button>
          </div>
          {fileError && (
            <div style={{ marginTop: 8 }}>
              <Notice tone="critical" title="Couldn't open that file">
                {fileError}
              </Notice>
            </div>
          )}
        </Card>
      )}

      <Card title="Planner">
        <div className="grid-2">
          <Field label="Method">
            <Select value={settings.method} onChange={(method) => updateSettings({ method, ...(method === "simplex" || method === "bnb" ? { slotMinutes: 60 } : {}) })} options={methods.map(([k, m]) => ({ value: k, label: `${m.label}${m.exact ? " — exact" : ""}` }))} />
          </Field>
          <Field label="Slot length" hint="shorter slots plan more precisely, and take longer">
            <Segmented
              label="Slot length"
              value={settings.slotMinutes}
              onChange={(slotMinutes) => updateSettings({ slotMinutes })}
              options={(meta?.slot_choices ?? [60, 30, 15]).filter((m) => !ownSlow || m === 60).map((m) => ({ value: m, label: `${m} min` }))}
            />
          </Field>
        </div>
        <p className="footnote">
          MILP is the default: it finds the cheapest plan that keeps every rule. The others are here to compare (see Algorithms); our own simplex and branch and bound
          are teaching versions and need one-hour slots.
        </p>
      </Card>

      <Card title="Appearance">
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
      </Card>

      <SavedHomes />

      <section id="sources" className="stack">
        <Card title="Tariffs on file" subtitle="Only verified versions are used for bills; each shows where its numbers come from.">
          <DataTable
            columns={[
              { key: "id", label: "Version" },
              { key: "source_ref", label: "Source", format: (v, row) => <a href={row.source_url as string} target="_blank" rel="noreferrer">{String(v)}</a> },
              { key: "effective_from", label: "In effect from" },
              { key: "effective_to", label: "Until", format: (v) => (v ? String(v) : "until replaced") },
              { key: "status", label: "Status" },
            ]}
            rows={(meta?.tariffs ?? []) as unknown as Record<string, unknown>[]}
          />
        </Card>
        <Card title="Data sources">
          <ul className="plain small">
            {(meta?.sources ?? []).map((s) => (
              <li key={s.what}>
                <strong>{s.what}:</strong>{" "}
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.ref}
                </a>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Assumptions" subtitle="Where we had to assume something, it is listed here so you can check it.">
          <ul className="plain small">
            {(meta?.assumptions ?? []).map((a) => (
              <li key={a.code}>
                <span className="tag">{a.code}</span> {a.text}
              </li>
            ))}
          </ul>
        </Card>
        <Notice title="Estimates, not meter readings">{meta?.estimate_notice}</Notice>
      </section>

      <Card title="More">
        <div className="row">
          <Link className="btn small" to="/quick-bill">
            Quick bill check
          </Link>
          <Link className="btn small" to="/algorithms">
            How it works: algorithms
          </Link>
          <Link className="btn small" to="/admin">
            Tariff admin
          </Link>
        </div>
      </Card>
    </div>
  );
}
