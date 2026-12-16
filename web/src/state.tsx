import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, api } from "./api";
import { load, save } from "./lib";
import type { Household, Meta, PlanResponse, PlanSettings } from "./types";

export type ThemeChoice = "system" | "light" | "dark";
export type Mode = "light" | "dark";

export interface PlanState {
  key: string;
  status: "loading" | "ok" | "error";
  data?: PlanResponse;
  error?: ApiError;
}

interface AppState {
  meta: Meta | null;
  metaError: string | null;
  household: Household | null;
  setHousehold: (home: Household | null) => void;
  updateHousehold: (change: (home: Household) => Household) => void;
  setupDone: boolean;
  setSetupDone: (done: boolean) => void;
  settings: PlanSettings;
  updateSettings: (patch: Partial<PlanSettings>) => void;
  theme: ThemeChoice;
  setTheme: (theme: ThemeChoice) => void;
  mode: Mode;
  plan: PlanState | null;
  planKey: string;
  requestPlan: (force?: boolean) => void;
}

const AppContext = createContext<AppState | null>(null);

function defaultSettings(): PlanSettings {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, scenario: "typical", method: "milp", slotMinutes: 60, outageDay: true };
}

function systemMode(): Mode {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [household, setHouseholdState] = useState<Household | null>(() => load<Household | null>("bijli.household", null));
  const [setupDone, setSetupDoneState] = useState<boolean>(() => load("bijli.setupDone", false));
  const [settings, setSettings] = useState<PlanSettings>(() => ({ ...defaultSettings(), ...load<Partial<PlanSettings>>("bijli.settings", {}) }));
  const [theme, setThemeState] = useState<ThemeChoice>(() => load<ThemeChoice>("bijli.theme", "system"));
  const [system, setSystem] = useState<Mode>(systemMode);
  const [plan, setPlan] = useState<PlanState | null>(null);
  const inflight = useRef<string | null>(null);
  const planRef = useRef<PlanState | null>(null);

  useEffect(() => {
    api.meta().then(setMeta, (error: Error) => setMetaError(error.message));
  }, []);

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!query) return;
    const listen = () => setSystem(query.matches ? "dark" : "light");
    query.addEventListener("change", listen);
    return () => query.removeEventListener("change", listen);
  }, []);

  const mode: Mode = theme === "system" ? system : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const setHousehold = useCallback((home: Household | null) => {
    setHouseholdState(home);
    save("bijli.household", home);
  }, []);

  const updateHousehold = useCallback((change: (home: Household) => Household) => {
    setHouseholdState((current) => {
      if (!current) return current;
      const next = change(current);
      save("bijli.household", next);
      return next;
    });
  }, []);

  const setSetupDone = useCallback((done: boolean) => {
    setSetupDoneState(done);
    save("bijli.setupDone", done);
  }, []);

  const updateSettings = useCallback((patch: Partial<PlanSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      save("bijli.settings", next);
      return next;
    });
  }, []);

  const setTheme = useCallback((choice: ThemeChoice) => {
    setThemeState(choice);
    save("bijli.theme", choice);
  }, []);

  const planKey = useMemo(() => (household ? JSON.stringify([household, settings]) : ""), [household, settings]);

  const requestPlan = useCallback(
    (force = false) => {
      if (!household || !planKey) return;
      const current = planRef.current;
      if (!force && (inflight.current === planKey || (current?.key === planKey && current.status === "ok"))) return;
      const key = planKey;
      inflight.current = key;
      const loading: PlanState = { key, status: "loading", data: current?.data };
      planRef.current = loading;
      setPlan(loading);
      api.plan(household, settings).then(
        (data) => {
          if (inflight.current !== key) return;
          inflight.current = null;
          planRef.current = { key, status: "ok", data };
          setPlan(planRef.current);
        },
        (error: ApiError) => {
          if (inflight.current !== key) return;
          inflight.current = null;
          planRef.current = { key, status: "error", error };
          setPlan(planRef.current);
        },
      );
    },
    [household, settings, planKey],
  );

  const value: AppState = {
    meta,
    metaError,
    household,
    setHousehold,
    updateHousehold,
    setupDone,
    setSetupDone,
    settings,
    updateSettings,
    theme,
    setTheme,
    mode,
    plan,
    planKey,
    requestPlan,
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error("useApp outside AppProvider");
  return state;
}

/** The plan for the current household and settings; fetched once and shared by the Plan and Bill screens. */
export function usePlan(): PlanState | null {
  const { plan, planKey, requestPlan, household } = useApp();
  useEffect(() => {
    if (household) requestPlan();
  }, [planKey, requestPlan, household]);
  if (!household) return null;
  if (!plan || plan.key !== planKey) return { key: planKey, status: "loading", data: plan?.data };
  return plan;
}

/** Done ticks for today's plan, kept in this browser for the day. */
export function useDoneTicks(day: string): [Set<string>, (id: string) => void] {
  const storageKey = `bijli.done.${day}`;
  const [done, setDone] = useState<Set<string>>(() => new Set(load<string[]>(storageKey, [])));
  const toggle = useCallback(
    (id: string) => {
      setDone((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        save(storageKey, [...next]);
        return next;
      });
    },
    [storageKey],
  );
  return [done, toggle];
}
