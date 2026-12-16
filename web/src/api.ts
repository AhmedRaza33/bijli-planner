import { clientId } from "./lib";
import type { AlgorithmsDemo, Bill, Calibration, Draft, Household, Meta, PlanResponse, PlanSettings, TariffInfo, WhatIfResult } from "./types";

export class ApiError extends Error {
  status: number;
  problems: string[];

  constructor(status: number, message: string, problems: string[] = []) {
    super(message);
    this.status = status;
    this.problems = problems;
  }
}

interface Options {
  method?: string;
  json?: unknown;
  token?: string;
  owner?: boolean;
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
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.owner) headers["X-Client-Id"] = clientId();
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? (options.json !== undefined ? "POST" : "GET"),
      headers,
      body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the planner. Is the server running?");
  }
  if (!response.ok) {
    let detail: unknown = null;
    try {
      detail = (await response.json()).detail;
    } catch {
      detail = null;
    }
    const message = explain(detail, `The server answered ${response.status} ${response.statusText}.`);
    if (message instanceof ApiError) {
      message.status = response.status;
      throw message;
    }
    throw new ApiError(response.status, message);
  }
  return (await response.json()) as T;
}

export interface Match {
  type_id: string;
  name: string;
  score: number;
  matched: string;
  how: string;
}

export interface BillCheck {
  bill: Bill;
  class: string;
  class_reason: string;
  tariff: TariffInfo;
}

export interface SavedHome {
  id: number;
  name: string;
  city: string;
  updated_at: string;
}

export interface SavedRun {
  id: number;
  created_at: string;
  year: number;
  month: number;
  scenario: string;
  algorithm: string;
  status: string;
  tariff_version_id: string;
  slot_minutes: number;
  baseline_cost_rs: number;
  cost_rs: number;
  solve_ms: number;
  bill_habits: number | null;
  bill_plan: number | null;
}

function planBody(s: PlanSettings) {
  return { year: s.year, month: s.month, scenario: s.scenario, method: s.method, slot_minutes: s.slotMinutes, outage_day: s.outageDay };
}

export const api = {
  meta: () => request<Meta>("/api/meta"),
  samples: () => request<Household[]>("/api/samples"),
  search: (q: string) => request<Match[]>(`/api/appliances/search?q=${encodeURIComponent(q)}&limit=6`),
  check: (household: Household) => request<{ problems: string[] }>("/api/check", { json: { household } }),
  plan: (household: Household, s: PlanSettings) => request<PlanResponse>("/api/plan", { json: { household, ...planBody(s) } }),
  calibrate: (household: Household) => request<Calibration[]>("/api/calibrate", { json: { household } }),
  billCheck: (body: Record<string, unknown>) => request<BillCheck>("/api/bill-check", { json: body }),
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
      request<{ path: string; old: unknown; new: unknown }[]>(`/api/admin/drafts/${encodeURIComponent(id)}/diff?against=${encodeURIComponent(against)}`, { token }),
    crossCheck: (token: string, id: string, text: string) =>
      request<{ field: string; value: number; lines: number[]; found: boolean }[]>(`/api/admin/drafts/${encodeURIComponent(id)}/cross-check`, { token, json: { text } }),
    sroRows: (token: string, text: string) =>
      request<{ label: string; line_no: number; line: string; numbers: number[] }[]>("/api/admin/sro-rows", { token, json: { text } }),
  },
};
