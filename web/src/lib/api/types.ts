// Mirrors bijli.models.household (the JSON the API takes) and api/serialize.py (what it returns).
// Copied unchanged from the first website; the API itself did not change.

export type Role = "essential" | "flexible" | "comfort";
export type RunMode = "fixed" | "pausable" | "one_go";

export interface Appliance {
  key: string;
  name: string;
  quantity: number;
  power_w: number;
  hours_summer: number;
  hours_winter: number;
  days_per_week: number;
  role: Role;
  run: RunMode;
  usual_start: number;
  window_start: number;
  window_end: number;
  type_id: string | null;
  on_backup: boolean;
  min_run_minutes: number;
  precool: boolean;
}

export interface BillRecord {
  year: number;
  month: number;
  units: number;
  peak_units: number | null;
  export_units: number;
  mdi_kw: number | null;
  amount_rs: number | null;
}

export interface StorageSystem {
  setup: "ups" | "hybrid";
  chemistry: "lead_acid" | "lithium";
  capacity_kwh: number;
  usable_fraction: number | null;
  round_trip_eff: number | null;
  inverter_eff: number | null;
  max_charge_kw: number | null;
  max_discharge_kw: number | null;
  idle_w: number;
  reserve_kwh: number;
  price_rs: number | null;
  cycle_life: number | null;
  grid_charging_allowed: boolean;
}

export interface OutageWindow {
  start_hour: number;
  end_hour: number;
  days_per_week: number;
}

export interface Household {
  name: string;
  utility: string;
  city: string;
  sanctioned_load_kw: number;
  phase: number;
  consumer_class: string;
  export_mode: string;
  pv_kwp: number;
  extra_loss_pct: number;
  import_limit_kw: number | null;
  filer: boolean;
  fca_rs_per_kwh: number | null;
  electricity_duty_pct: number | null;
  ptv_fee_rs: number;
  appliances: Appliance[];
  bills: BillRecord[];
  storage: StorageSystem | null;
  outages: OutageWindow[];
  ac_set_c: number;
  ac_min_c: number;
  comfort_point_rs: number;
}

export interface ApplianceType {
  id: string;
  name: string;
  power_w: number;
  power_min_w: number;
  power_max_w: number;
  hours_summer: number;
  hours_winter: number;
  days_per_week: number;
  role: Role;
  run: RunMode;
  usual_start: number;
  window_start: number;
  window_end: number;
  source: string;
  min_run_minutes: number;
  aliases: string[];
}

export interface TariffInfo {
  id: string;
  name: string;
  source_ref: string;
  source_url: string;
  notified_on: string | null;
  effective_from: string;
  effective_to: string | null;
  review_after: string | null;
  status: string;
}

export interface MethodInfo {
  label: string;
  exact: boolean;
  own: boolean;
}

export interface Meta {
  cities: string[];
  locations: { name: string; default_utility: string | null }[];
  utilities: { code: string; name: string; group: string }[];
  roles: Role[];
  run_modes: RunMode[];
  export_modes: string[];
  class_choices: string[];
  scenarios: Record<string, string>;
  methods: Record<string, MethodInfo>;
  default_method: string;
  slot_choices: number[];
  appliances: ApplianceType[];
  tariffs: TariffInfo[];
  chemistry: Record<string, { label: string; round_trip: number; usable: number; cycles: number }>;
  setups: Record<string, string>;
  whatif_changes: Record<string, string>;
  assumptions: { code: string; text: string }[];
  sources: { what: string; ref: string; url: string }[];
  estimate_notice: string;
}

export interface BillLine {
  group: string;
  label: string;
  amount: number;
  note: string;
}

export interface Bill {
  tariff_id: string;
  consumer_class: string;
  billed_units: number;
  peak_units: number;
  offpeak_units: number;
  energy_charges: number;
  fixed_charges: number;
  adjustments: number;
  taxes: number;
  payable: number;
  export_credit: number;
  net_cost: number;
  is_estimate: boolean;
  lines: BillLine[];
  warnings: string[];
}

export interface Slot {
  t: number;
  time: string;
  solar_kw: number;
  fixed_kw: number;
  flexible_kw: number;
  thermal_kw: number;
  load_kw: number;
  import_kw: number;
  export_kw: number;
  curtailed_kw: number;
  charge_kw: number;
  discharge_kw: number;
  battery_kwh: number | null;
  unserved_kw: number;
  price: number;
  peak: boolean;
  grid_on: boolean;
  marginal_value: number | null;
  usual_load_kw: number;
  usual_import_kw: number;
  usual_battery_kwh: number | null;
}

export interface ScheduleItem {
  key: string;
  name: string;
  kind: RunMode;
  usual_text: string;
  planned_text: string;
  moved: boolean;
  feasible: boolean;
  energy_kwh: number;
  usual_cost_rs: number;
  plan_cost_rs: number;
  saving_rs: number;
  solar_share: number;
  run_share: number;
  reason: string;
  first_slot: number | null;
}

export interface ActionItem {
  kind: "charge" | "discharge" | "reserve" | "precool" | "hold";
  title: string;
  when: string;
  reason: string;
  first_slot: number;
  energy_kwh: number;
}

export interface Room {
  key: string;
  name: string;
  outdoor_c: number[];
  usual_c: number[];
  plan_c: number[];
  comfort_max_c: (number | null)[];
  usual_kw: number[];
  plan_kw: number[];
}

export interface GuardAction {
  key: string;
  title: string;
  units: number;
  comfort: number;
  detail: string;
  chosen: boolean;
}

export interface Guard {
  units: number;
  limit: number;
  need: number;
  bill_now: number;
  bill_after: number;
  saving_rs: number;
  comfort: number;
  comfort_rs: number;
  worth_it: boolean;
  greedy_comfort: number | null;
  cells: number;
  message: string;
  point_rs: number;
  assumptions: string[];
  actions: GuardAction[];
}

export interface Usage {
  year: number;
  month: number;
  import_kwh: number;
  export_kwh: number;
  peak_import_kwh: number;
  peak_export_kwh: number;
  max_demand_kw: number;
}

export interface PlanResponse {
  meta: {
    home_name: string;
    year: number;
    month: number;
    days: number;
    scenario: string;
    method: string;
    method_label: string;
    exact: boolean;
    status: string;
    solve_ms: number;
    slot_minutes: number;
    T: number;
    tariff: TariffInfo;
    billing_class: string;
    class_reason: string;
    k: number;
    k_note: string;
    outage_day: boolean;
    outage_share: number;
    has_outages: boolean;
    prices_note: string;
    export_basis: string;
    peak_window: [number, number];
    export_credit: number;
    estimate_notice: string;
    stats: Record<string, number | string>;
  };
  slots: Slot[];
  items: ScheduleItem[];
  actions: ActionItem[];
  bills: { habits: Bill; plan: Bill; plan_range: [number, number] | null };
  usage: { habits: Usage; plan: Usage };
  day: {
    habits_cost_rs: number;
    plan_cost_rs: number;
    saving_rs: number;
    solar_kwh: number;
    self_use_kwh: number;
    import_kwh: number;
    export_kwh: number;
    load_kwh: number;
    usual_import_kwh: number;
    unserved_kwh: number;
    max_import_kw: number;
  };
  monthly_saving_rs: number;
  objective: { plan: Record<string, number>; habits: Record<string, number> };
  battery: null | {
    capacity_kwh: number;
    min_kwh: number;
    floor_kwh: number;
    max_kwh: number;
    mode: string;
    mode_label: string;
    start_kwh: number | null;
    usual_start_kwh: number | null;
    round_trip_ac: number;
    wear_rs_per_kwh: number;
    defaults_used: string[];
    charge_kwh: number;
    discharge_kwh: number;
  };
  rooms: Room[];
  guard: Guard | null;
  slab_note: null | { units: number; limit: number; units_over: number; saving_rs: number; message: string };
  warnings: string[];
  notes: string[];
  violations: string[];
}

export interface PlanSettings {
  year: number;
  month: number;
  scenario: string;
  method: string;
  slotMinutes: number;
  outageDay: boolean;
}

export interface WhatIfResult {
  change: string;
  title: string;
  cost_rs: number | null;
  notes: string[];
  annual_before: number;
  annual_after: number;
  annual_saving: number;
  payback_years: number | null;
  months: { year: number; month: number; before_rs: number; after_rs: number; before_units: number; after_units: number; saving_rs: number }[];
}

export interface Calibration {
  season: string;
  bill_months: [number, number][];
  billed_units: number;
  estimated_units: number;
  days: number;
  /** The factor that would make the list match the bills; not applied. */
  k: number;
  /** Always false now: the plan uses the list as entered. */
  applied: boolean;
  /** How the list compares with the bills. */
  match: "close" | "high" | "low" | "none";
  message: string;
  billed_per_day: number;
  estimated_per_day: number;
}

export interface BenchSeries {
  name: string;
  key: string;
  x: number[];
  y: number[];
  slope: number | null;
  growth: number | null;
}

export interface BenchExperiment {
  id: string;
  title: string;
  x_label: string;
  y_label: string;
  series: BenchSeries[];
  note?: string;
  log_x?: boolean;
  seconds: number;
}

export interface AlgorithmsDemo {
  dijkstra: {
    graph: { nodes: string[]; edges: { from: number; to: number; cost: number }[] };
    source: number;
    sink: number;
    dag: { cost: number; path: string[] };
    bellman_ford: { cost: number; path: string[]; passes: number };
    dijkstra: { cost: number; path: string[] };
    dijkstra_shifted: { shift: number; cost: number; path: string[] };
  };
  cover: { units: number[]; comfort: number[]; need: number; greedy: number; optimal: number; dp_choice: number[]; greedy_choice: number[] };
  partition: { numbers: number[]; limit_kw: number; fits: boolean; slot_1: number[] | null; dp: number[] | null };
  benchmarks: null | { generated: string; machine: string; quick: boolean; experiments: BenchExperiment[] };
}

export interface Draft {
  id: string;
  status: string;
  created_by: string;
  verified_by: string | null;
  problems: string[];
  history: { at: string; by: string; action: string; note: string }[];
  tariff: Record<string, unknown>;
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

export interface DiffRow {
  path: string;
  old: unknown;
  new: unknown;
}

export interface CrossCheckRow {
  field: string;
  value: number;
  lines: number[];
  found: boolean;
}
