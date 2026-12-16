import { lazy, Suspense, useEffect } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { Icon, Loading, Notice } from "./components/ui";
import BillPage from "./pages/Bill";
import PlanPage from "./pages/Plan";
import QuickBill from "./pages/QuickBill";
import SettingsPage from "./pages/Settings";
import { Appliances, Bills, Connection, SolarBackup } from "./pages/Setup";
import Welcome from "./pages/Welcome";
import WhatIfPage from "./pages/WhatIf";
import { useApp } from "./state";

const Algorithms = lazy(() => import("./pages/Algorithms"));
const Admin = lazy(() => import("./pages/Admin"));

const TABS = [
  { to: "/plan", label: "Plan", icon: "plan" },
  { to: "/bill", label: "Bill", icon: "bill" },
  { to: "/what-if", label: "What-if", icon: "whatif" },
  { to: "/settings", label: "Settings", icon: "settings" },
];

function NotFound() {
  return (
    <div className="stack">
      <h1>Page not found</h1>
      <p>
        <Link to="/">Go to the start</Link>
      </p>
    </div>
  );
}

export default function App() {
  const { household, setupDone, metaError } = useApp();
  const location = useLocation();
  const showTabs = setupDone && Boolean(household) && !location.pathname.startsWith("/setup");

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className="app">
      <header className="topbar">
        <Link to={setupDone ? "/plan" : "/"} className="brand">
          <span className="brand-mark">
            <Icon name="bolt" size={18} />
          </span>
          Bijli planner
        </Link>
        {showTabs && household && <span className="home-name" title={household.name}>{household.name}</span>}
        {showTabs && (
          <nav className="topnav" aria-label="Main">
            {TABS.map((t) => (
              <NavLink key={t.to} to={t.to}>
                {t.label}
              </NavLink>
            ))}
            <NavLink to="/algorithms">Algorithms</NavLink>
          </nav>
        )}
      </header>
      <main>
        {metaError && (
          <div style={{ marginBottom: 16 }}>
            <Notice tone="critical" title="Can't reach the planner">
              {metaError} Start the server with <span className="code">python -m uvicorn api.main:app</span>.
            </Notice>
          </div>
        )}
        <Suspense fallback={<Loading text="Loading…" />}>
          <Routes>
            <Route path="/" element={setupDone && household ? <Navigate to="/plan" replace /> : <Welcome />} />
            <Route path="/start" element={<Welcome />} />
            <Route path="/quick-bill" element={<QuickBill />} />
            <Route path="/setup/connection" element={<Connection />} />
            <Route path="/setup/solar" element={<SolarBackup />} />
            <Route path="/setup/appliances" element={<Appliances />} />
            <Route path="/setup/bills" element={<Bills />} />
            <Route path="/plan" element={<PlanPage />} />
            <Route path="/bill" element={<BillPage />} />
            <Route path="/what-if" element={<WhatIfPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/algorithms" element={<Algorithms />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      {showTabs && (
        <nav className="tabbar" aria-label="Main">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to}>
              <Icon name={t.icon} size={22} />
              {t.label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
