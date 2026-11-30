// Pure timesheet types and maths — safe to import from client components.

/**
 * Labour & equipment timesheets: hours by person/crew or plant item per day,
 * optionally against a schedule task. Draft → submitted → approved/rejected.
 * Approved rows are locked; cost = hours × rate + overtime × rate × 1.5.
 */
export type TimesheetKind = "labour" | "equipment";
export type TimesheetStatus = "draft" | "submitted" | "approved" | "rejected";

export type TimesheetEntry = {
  id: string;
  org_id: string;
  project_id: string;
  work_date: string;
  kind: TimesheetKind;
  /** Worker, crew or plant item ("J. Ramdial", "Formwork gang A", "CAT 320 excavator"). */
  name: string;
  /** Trade for labour, equipment type for plant. */
  trade: string;
  task_id: string | null;
  hours: number;
  overtime_hours: number;
  /** TTD per hour (optional). */
  rate: number | null;
  notes: string;
  status: TimesheetStatus;
  created_by: string;
  created_by_id: string;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
};

export const OVERTIME_MULTIPLIER = 1.5;

export const LABOUR_TRADES = [
  "Labourer",
  "Mason",
  "Carpenter",
  "Steel fixer",
  "Electrician",
  "Plumber",
  "Welder",
  "Painter",
  "Plant operator",
  "Driver",
  "Foreman",
  "Supervisor",
  "Engineer",
] as const;

export const EQUIPMENT_TYPES = [
  "Excavator",
  "Backhoe",
  "Crane",
  "Dump truck",
  "Roller",
  "Concrete pump",
  "Concrete mixer",
  "Generator",
  "Compressor",
  "Forklift",
  "Scaffold",
] as const;

export function entryCost(e: Pick<TimesheetEntry, "hours" | "overtime_hours" | "rate">) {
  if (e.rate == null) return null;
  return Math.round((e.hours * e.rate + e.overtime_hours * e.rate * OVERTIME_MULTIPLIER) * 100) / 100;
}

export type TimesheetWrite = Pick<
  TimesheetEntry,
  "work_date" | "kind" | "name" | "trade" | "task_id" | "hours" | "overtime_hours" | "rate" | "notes"
>;

export type TimesheetTotals = {
  labourHours: number;
  overtimeHours: number;
  equipmentHours: number;
  cost: number;
  /** Rows without a rate (cost unknown). */
  unpriced: number;
  headcountByDay: Record<string, number>;
  byTrade: { trade: string; hours: number; cost: number }[];
  byTask: { task_id: string | null; hours: number; cost: number }[];
};

/** Week/period roll-up. One pass, no per-row lookups. */
export function timesheetTotals(rows: readonly TimesheetEntry[]): TimesheetTotals {
  let labourHours = 0;
  let overtimeHours = 0;
  let equipmentHours = 0;
  let cost = 0;
  let unpriced = 0;
  const heads = new Map<string, Set<string>>();
  const trade = new Map<string, { hours: number; cost: number }>();
  const task = new Map<string | null, { hours: number; cost: number }>();
  for (const e of rows) {
    const h = e.hours + e.overtime_hours;
    const c = entryCost(e);
    if (c == null) unpriced += 1;
    else cost += c;
    if (e.kind === "labour") {
      labourHours += e.hours;
      overtimeHours += e.overtime_hours;
      const set = heads.get(e.work_date) ?? new Set<string>();
      set.add(e.name.toLowerCase());
      heads.set(e.work_date, set);
    } else {
      equipmentHours += h;
    }
    const tk = `${e.kind === "equipment" ? "Plant · " : ""}${e.trade || "Unspecified"}`;
    const t = trade.get(tk) ?? { hours: 0, cost: 0 };
    t.hours += h;
    t.cost += c ?? 0;
    trade.set(tk, t);
    const k = task.get(e.task_id) ?? { hours: 0, cost: 0 };
    k.hours += h;
    k.cost += c ?? 0;
    task.set(e.task_id, k);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    labourHours: round(labourHours),
    overtimeHours: round(overtimeHours),
    equipmentHours: round(equipmentHours),
    cost: round(cost),
    unpriced,
    headcountByDay: Object.fromEntries([...heads].map(([d, s]) => [d, s.size])),
    byTrade: [...trade]
      .map(([t, v]) => ({ trade: t, hours: round(v.hours), cost: round(v.cost) }))
      .sort((a, b) => b.hours - a.hours),
    byTask: [...task]
      .map(([id, v]) => ({ task_id: id, hours: round(v.hours), cost: round(v.cost) }))
      .sort((a, b) => b.hours - a.hours),
  };
}

/** Monday of the ISO week containing `iso` (YYYY-MM-DD). */
export function weekStart(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
