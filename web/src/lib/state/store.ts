// The household, its plan settings and the theme live in this browser (localStorage), as they did
// in the first website. This small external store reads them once on the client; on the server and
// during hydration it reports `ready: false`, so pages render a skeleton instead of a wrong guess.

import type { Household, PlanSettings } from "@/lib/api/types";
import { defaultSettings } from "@/lib/domain/plan";
import { KEYS, load, save } from "./storage";

export type ThemeChoice = "system" | "light" | "dark";

export interface Persisted {
  household: Household | null;
  setupDone: boolean;
  settings: PlanSettings;
  theme: ThemeChoice;
}

export interface Snapshot extends Persisted {
  ready: boolean;
}

const SERVER: Snapshot = {
  ready: false,
  household: null,
  setupDone: false,
  settings: { year: 2026, month: 1, scenario: "typical", method: "milp", slotMinutes: 60, outageDay: true },
  theme: "system",
};

let current: Snapshot | null = null;
const listeners = new Set<() => void>();

function read(): Snapshot {
  return {
    ready: true,
    household: load<Household | null>(KEYS.household, null),
    setupDone: load(KEYS.setupDone, false),
    settings: { ...defaultSettings(), ...load<Partial<PlanSettings>>(KEYS.settings, {}) },
    theme: load<ThemeChoice>(KEYS.theme, "system"),
  };
}

export function getSnapshot(): Snapshot {
  if (!current) current = read();
  return current;
}

export function getServerSnapshot(): Snapshot {
  return SERVER;
}

function emit() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  // Another tab changed the home or settings: follow it.
  if (event.key === null || [KEYS.household, KEYS.setupDone, KEYS.settings, KEYS.theme].includes(event.key as never)) {
    current = read();
    emit();
  }
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

const STORAGE_KEY: Record<keyof Persisted, string> = {
  household: KEYS.household,
  setupDone: KEYS.setupDone,
  settings: KEYS.settings,
  theme: KEYS.theme,
};

export function update(patch: Partial<Persisted>): void {
  current = { ...getSnapshot(), ...patch };
  for (const key of Object.keys(patch) as (keyof Persisted)[]) save(STORAGE_KEY[key], current[key]);
  emit();
}

export const actions = {
  setHousehold(home: Household | null) {
    update({ household: home });
  },
  /** A different home takes this one's place; the bill read for the old home no longer applies. */
  replaceHousehold(home: Household | null, setupDone: boolean) {
    save(KEYS.lastBill, null);
    update({ household: home, setupDone });
  },
  updateHousehold(change: (home: Household) => Household) {
    const home = getSnapshot().household;
    if (home) update({ household: change(home) });
  },
  setSetupDone(done: boolean) {
    update({ setupDone: done });
  },
  updateSettings(patch: Partial<PlanSettings>) {
    update({ settings: { ...getSnapshot().settings, ...patch } });
  },
  setTheme(theme: ThemeChoice) {
    update({ theme });
  },
};
