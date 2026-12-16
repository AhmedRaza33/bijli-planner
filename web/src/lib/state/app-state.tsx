"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import type { Household, Meta, PlanResponse, PlanSettings } from "@/lib/api/types";
import { KEYS, load, save } from "./storage";
import { actions, getServerSnapshot, getSnapshot, subscribe, type ThemeChoice } from "./store";

export type Mode = "light" | "dark";
export type { ThemeChoice };

export interface PlanState {
  key: string;
  status: "loading" | "ok" | "error";
  data?: PlanResponse;
  error?: ApiError;
}

interface AppState {
  /** False on the server and during hydration: nothing from this browser has been read yet. */
  ready: boolean;
  meta: Meta | null;
  metaError: string | null;
  retryMeta: () => void;
  household: Household | null;
  setHousehold: (home: Household | null) => void;
  /** Puts a different home (or none) in this browser, forgetting what belonged to the old one. */
  replaceHousehold: (home: Household | null, setupDone: boolean) => void;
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

// --- reference data, fetched once per page load ----------------------------------------------------

let metaPromise: Promise<Meta> | null = null;

function loadMeta(): Promise<Meta> {
  if (!metaPromise) {
    metaPromise = api.meta().catch((error) => {
      metaPromise = null;
      throw error;
    });
  }
  return metaPromise;
}

// --- the device's colour scheme --------------------------------------------------------------------

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeScheme(listener: () => void): () => void {
  const query = window.matchMedia?.(DARK_QUERY);
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

function schemeSnapshot(): Mode {
  return window.matchMedia?.(DARK_QUERY).matches ? "dark" : "light";
}

export function AppProvider({ children }: { children: ReactNode }) {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const system = useSyncExternalStore(subscribeScheme, schemeSnapshot, () => "light" as Mode);
  const mode: Mode = snap.theme === "system" ? system : snap.theme;

  useEffect(() => {
    // The inline script in <head> set the theme before the first paint; keep it in step from here on.
    if (snap.ready) document.documentElement.dataset.theme = mode;
  }, [mode, snap.ready]);

  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaAttempt, setMetaAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    loadMeta().then(
      (m) => {
        if (!live) return;
        setMeta(m);
        setMetaError(null);
      },
      (error) => live && setMetaError(errorMessage(error)),
    );
    return () => {
      live = false;
    };
  }, [metaAttempt]);
  const retryMeta = useCallback(() => setMetaAttempt((n) => n + 1), []);

  const { household, settings } = snap;
  const [plan, setPlan] = useState<PlanState | null>(null);
  const inflight = useRef<string | null>(null);
  const planRef = useRef<PlanState | null>(null);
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
        (error: unknown) => {
          if (inflight.current !== key) return;
          inflight.current = null;
          planRef.current = { key, status: "error", error: error instanceof ApiError ? error : new ApiError(0, errorMessage(error)) };
          setPlan(planRef.current);
        },
      );
    },
    [household, settings, planKey],
  );

  const value: AppState = {
    ready: snap.ready,
    meta,
    metaError,
    retryMeta,
    household,
    setHousehold: actions.setHousehold,
    replaceHousehold: actions.replaceHousehold,
    updateHousehold: actions.updateHousehold,
    setupDone: snap.setupDone,
    setSetupDone: actions.setSetupDone,
    settings,
    updateSettings: actions.updateSettings,
    theme: snap.theme,
    setTheme: actions.setTheme,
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

/** Done ticks for today's plan, kept in this browser for the day. Only call it on the client. */
export function useDoneTicks(day: string): [Set<string>, (id: string) => void] {
  const storageKey = KEYS.done(day);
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
