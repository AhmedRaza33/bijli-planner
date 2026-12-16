import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { Card, Icon, Notice } from "../components/ui";
import { newHousehold } from "../lib";
import { useApp } from "../state";
import type { Household } from "../types";

export default function Welcome() {
  const { meta, household, setHousehold, setupDone, setSetupDone } = useApp();
  const [samples, setSamples] = useState<Household[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    api.samples().then(setSamples, () => setSamples([]));
  }, []);

  const tariff = meta?.tariffs.find((t) => t.status === "verified");

  const startFull = () => {
    if (household && setupDone) {
      if (!window.confirm(`Start a new home? “${household.name}” will be replaced in this browser (save it in Settings first to keep it).`)) return;
      setHousehold(newHousehold());
    } else if (!household) {
      setHousehold(newHousehold());
    }
    setSetupDone(false);
    navigate("/setup/connection");
  };

  const trySample = (home: Household) => {
    setHousehold(home);
    setSetupDone(true);
    navigate("/plan");
  };

  return (
    <div className="stack">
      <div className="steps" aria-hidden>
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={i === 1 ? "on" : ""} />
        ))}
      </div>
      <div className="page-head">
        <h1>Pay less for electricity, without giving anything up</h1>
        <p className="muted">
          Tell us about your connection, solar, battery and appliances. We work out when to run the ones that can wait, when to charge the battery and
          when to cool the house, so your bill is as low as it can be — and every rule you set is kept.
        </p>
      </div>

      {household && setupDone && (
        <Card>
          <div className="row between">
            <div>
              <strong>{household.name}</strong>
              <p className="muted small">Your saved home in this browser.</p>
            </div>
            <Link className="btn primary" to="/plan">
              Open my plan
            </Link>
          </div>
        </Card>
      )}

      <div className="choice-grid">
        <button className="choice" onClick={() => navigate("/quick-bill")}>
          <span className="kind-icon">
            <Icon name="bill" />
          </span>
          <strong>Quick bill check</strong>
          <span className="muted">Two minutes. Enter the units from your bill and see every line of it worked out, with the tariff it uses.</span>
        </button>
        <button className="choice" onClick={startFull}>
          <span className="kind-icon">
            <Icon name="plan" />
          </span>
          <strong>Full plan</strong>
          <span className="muted">About ten minutes. A plan for each day, your bill with and without it, and what panels or a battery would save.</span>
        </button>
      </div>

      {samples.length > 0 && (
        <Card title="Or look around with a sample home" subtitle="Five example homes, from a small protected connection to a hybrid inverter with a lithium battery.">
          <div className="row">
            {samples.map((home) => (
              <button key={home.name} className="chip" onClick={() => trySample(home)}>
                <Icon name="home" size={16} />
                {home.name}
              </button>
            ))}
          </div>
        </Card>
      )}

      <Notice title="These are estimates">
        <p>{meta?.estimate_notice ?? "Results are estimates unless real-time meter data is available."}</p>
        {tariff && (
          <p className="small muted" style={{ marginTop: 4 }}>
            Rates from {tariff.source_ref}, in effect from {tariff.effective_from}. <Link to="/settings#sources">Sources and assumptions</Link>
          </p>
        )}
      </Notice>
    </div>
  );
}
