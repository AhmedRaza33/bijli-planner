// The planner's HTTP API. Same endpoints and request bodies as the first website (web/src/api.ts);
// only the error handling for an unreachable server is more careful, because Next.js answers with
// its own error page when the planner behind /api is down.

import { clientId } from "@/lib/state/storage";
import type {
  AlgorithmsDemo,
  BillCheck,
  Calibration,
  CrossCheckRow,
  DiffRow,
  Draft,
  Household,
  Match,
  Meta,
  PlanResponse,
  PlanSettings,
  SavedHome,
  SavedRun,
  WhatIfResult,
} from "./types";

export class ApiError extends Error {
  status: number;
  problems: string[];

  constructor(status: number, message: string, problems: string[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.problems = problems;
  }
}

export const UNREACHABLE = "Can't reach the planner right now. Check your connection, then try again.";

interface Options {
  method?: string;
  json?: unknown;
  token?: string;
  owner?: boolean;
  signal?: AbortSignal;
}

function explain(detail: unknown, fallback: string): ApiError | string {
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object" && "problems" in detail) {
    return new ApiError(422, "Please fix these first:", (detail as { problems: string[] }).problems);
  }
  if (Array.isArray(detail)) {
    // FastAPI validation errors: [{loc, msg}]
    return detail.map((d: { loc?: unknown[]; msg?: string }) => `${(d.loc ?? []).slice(1).join(" › ")}: ${d.msg ?? ""}`).join("; ");
  }
  return fallback;
}

async function request<T>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.owner) headers["X-Client-Id"] = clientId();
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? (options.json !== undefined ? "POST" : "GET"),
      headers,
      body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
      signal: options.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, UNREACHABLE);
  }
  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  if (!response.ok) {
    if (!isJson && response.status >= 500) throw new ApiError(response.status, UNREACHABLE);
    let detail: unknown = null;
    try {
      detail = (await response.json()).detail;
    } catch {
      detail = null;
    }
    const message = explain(detail, `The planner answered ${response.status} ${response.statusText}.`);
    if (message instanceof ApiError) {
      message.status = response.status;
      throw message;
    }
    throw new ApiError(response.status, message);
  }
  if (!isJson) throw new ApiError(response.status, UNREACHABLE);
  return (await response.json()) as T;
}

export function planBody(s: PlanSettings) {
  return { year: s.year, month: s.month, scenario: s.scenario, method: s.method, slot_minutes: s.slotMinutes, outage_day: s.outageDay };
}

export const api = {
  meta: () => request<Meta>("/api/meta"),
  samples: () => request<Household[]>("/api/samples"),
  search: (q: string, signal?: AbortSignal) => request<Match[]>(`/api/appliances/search?q=${encodeURIComponent(q)}&limit=6`, { signal }),
  check: (household: Household) => request<{ problems: string[] }>("/api/check", { json: { household } }),
  plan: (household: Household, s: PlanSettings) => request<PlanResponse>("/api/plan", { json: { household, ...planBody(s) } }),
  calibrate: (household: Household) => request<Calibration[]>("/api/calibrate", { json: { household } }),
  billCheck: (body: Record<string, unknown>, signal?: AbortSignal) => request<BillCheck>("/api/bill-check", { json: body, signal }),
  whatIf: (household: Household, change: Record<string, unknown>, year: number, month: number) =>
    request<WhatIfResult>("/api/whatif", { json: { household, change, year, month, months: 12 } }),
  algorithms: () => request<AlgorithmsDemo>("/api/algorithms"),
  homes: {
    list: () => request<SavedHome[]>("/api/households", { owner: true }),
    save: (household: Household) => request<{ id: number }>("/api/households", { json: { household }, owner: true }),
    load: (id: number) => request<Household>(`/api/households/${id}`, { owner: true }),
    remove: (id: number) => request<{ deleted: number }>(`/api/households/${id}`, { method: "DELETE", owner: true }),
    runs: (id: number) => request<SavedRun[]>(`/api/households/${id}/runs`, { owner: true }),
    saveRun: (id: number, s: PlanSettings) => request<{ id: number }>(`/api/households/${id}/runs`, { json: planBody(s), owner: true }),
  },
  admin: {
    me: (token: string) => request<{ name: string }>("/api/admin/me", { token }),
    drafts: (token: string) => request<Draft[]>("/api/admin/drafts", { token }),
    tariff: (token: string, id: string) => request<Record<string, unknown>>(`/api/admin/tariffs/${encodeURIComponent(id)}`, { token }),
    create: (token: string, tariff: Record<string, unknown>, baseId: string | null) =>
      request<Draft>("/api/admin/drafts", { token, json: { tariff, base_id: baseId } }),
    edit: (token: string, id: string, tariff: Record<string, unknown>) =>
      request<Draft>(`/api/admin/drafts/${encodeURIComponent(id)}`, { token, method: "PUT", json: { tariff } }),
    validate: (token: string, id: string) => request<Draft>(`/api/admin/drafts/${encodeURIComponent(id)}/validate`, { token, method: "POST" }),
    verify: (token: string, id: string, checked: boolean) =>
      request<Draft>(`/api/admin/drafts/${encodeURIComponent(id)}/verify`, { token, json: { checked_against_source: checked } }),
    publish: (token: string, id: string) => request<Draft>(`/api/admin/drafts/${encodeURIComponent(id)}/publish`, { token, method: "POST" }),
    diff: (token: string, id: string, against: string) =>
      request<DiffRow[]>(`/api/admin/drafts/${encodeURIComponent(id)}/diff?against=${encodeURIComponent(against)}`, { token }),
    crossCheck: (token: string, id: string, text: string) =>
      request<CrossCheckRow[]>(`/api/admin/drafts/${encodeURIComponent(id)}/cross-check`, { token, json: { text } }),
  },
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
