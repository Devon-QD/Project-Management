import {
  isSeeded,
  markSeeded,
  persistGlobal,
  persistentArray,
} from "@/lib/persistence/state";
import { rateTableOf, type AvailabilityPeriod, type RateTable } from "@/lib/schedule/availability";
import type { Contour } from "@/lib/schedule/contours";
import { rateInForce, type RateRow } from "@/lib/schedule/cost-loading";
import type { OverallocCalendars } from "@/lib/schedule/overallocation";
import type { DayHours, SpreadSegment } from "@/lib/schedule/timephased";
import { segmentsByTask } from "@/modules/schedule/segments-store";
import {
  hoursPerDayFromTimes,
  normalizeRanges,
  normalizeWeekTimes,
  toTimedWorkCalendar,
  weekdaysFromTimes,
  type TimeRange,
  type WeekTimes,
} from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";
import { projectCalendarOf } from "@/lib/schedule/elapsed";

export type ScheduleCalendarException = {
  date: string;
  name: string;
  working: boolean;
  /** Working hours on this date (release H). Absent = the weekday's hours. */
  times?: TimeRange[] | null;
};

export type ScheduleCalendar = {
  id: string;
  org_id?: string | null;
  project_id: string;
  msp_uid: number | null;
  name: string;
  is_project_calendar: boolean;
  /** Kept in sync with `working_times` when the calendar has them. */
  hours_per_day: number;
  weekdays: { day: number; working: boolean }[];
  exceptions: ScheduleCalendarException[];
  /**
   * Shift hours per weekday (release H): seven lists, 0 = Sunday, each of
   * `{ from: "07:00", to: "12:00" }` pieces (lib/schedule/working-time.ts).
   * Null / absent = a day-based calendar, exactly as before.
   */
  working_times?: WeekTimes | null;
};

export type ScheduleResource = {
  id: string;
  org_id?: string | null;
  project_id: string;
  msp_uid: number | null;
  name: string;
  type: "work" | "material" | "cost";
  user_id: string | null;
  calendar_id: string | null;
  max_units?: number | null;
  standard_rate?: number | null;
  /** Material unit ("m³", "t", "bags"); work resources leave it empty. */
  unit_label?: string | null;
  /** One-off charge each time the resource is used on a task (TT$). Phase 3 cost loading. */
  cost_per_use?: number | null;
  /** Budget cost code this resource's cost rolls up to. Phase 3 cost loading. */
  cost_code_id?: string | null;
  /** Most planned overtime hours a week (release D). Null = no cap. */
  max_overtime_week?: number | null;
  /** Units over time (1.40); none = `max_units` for all time. */
  availability?: AvailabilityPeriod[] | null;
};

/** Fields a person can set on a resource (create or edit). */
export type ScheduleResourcePatch = Partial<
  Pick<
    ScheduleResource,
    | "name"
    | "type"
    | "user_id"
    | "calendar_id"
    | "max_units"
    | "standard_rate"
    | "unit_label"
    | "cost_per_use"
    | "cost_code_id"
    | "max_overtime_week"
    | "availability"
  >
>;

/**
 * One row of a resource's rate table: `standard_rate` applies from
 * `effective_from` (null = from the start) until the next row's date.
 */
export type ScheduleResourceRate = {
  id: string;
  org_id?: string | null;
  project_id: string;
  resource_id: string;
  /** YYYY-MM-DD; null = from the start. */
  effective_from: string | null;
  /** TT$ per hour (work) or per unit (material). */
  standard_rate: number;
  /** TT$ per planned overtime hour; null = 1.5 × the standard rate. */
  overtime_rate?: number | null;
  /** Project's cost rate table, A to E (1.40); null = A. */
  rate_table?: RateTable | null;
};

/** A rate row as people edit it (no ids). */
export type RateInput = Pick<
  ScheduleResourceRate,
  "effective_from" | "standard_rate" | "overtime_rate"
>;

export type ScheduleAssignment = {
  id: string;
  org_id?: string | null;
  project_id: string;
  task_id: string;
  resource_id: string;
  /** 1 = 100% (one full-time person or crew). */
  units: number;
  /**
   * Planned work in hours for this assignment. Null on rows imported before
   * work was tracked: read it as duration × hours/day × units
   * (`seedEffortState` in lib/schedule/effort.ts).
   */
  work_hours?: number | null;
  /** Work contour; null = flat (lib/schedule/contours.ts). */
  contour?: Contour | null;
  /**
   * Planned overtime hours within `work_hours` (release D). Regular hours =
   * work − overtime; the duration comes from regular hours only. Null = none.
   */
  overtime_hours?: number | null;
  /** The resource's rate table this is costed at, A to E (1.40); null = A. */
  rate_table?: RateTable | null;
};

/** Hours a person typed for one day of an assignment (`schedule_assignment_days`). */
export type ScheduleAssignmentDay = {
  id: string;
  org_id?: string | null;
  project_id: string;
  assignment_id: string;
  /** YYYY-MM-DD. */
  date: string;
  hours: number;
  overtime_hours?: number | null;
};

/** An assignment with its typed days, ready for the timephased engine. */
export type TimephasedAssignment = ScheduleAssignment & { days: DayHours[] | null };

export type ScheduleImportBatch = {
  id: string;
  org_id: string;
  project_id: string;
  filename: string;
  format: string;
  created_at: string;
  created_by: string;
  created_by_name: string;
  undone_at: string | null;
  task_ids: string[];
  calendar_ids: string[];
  resource_ids: string[];
  assignment_ids: string[];
  baseline_ids: string[];
  mode?: "append" | "match" | "replace";
  backup_file_id?: string | null;
  replaced_task_ids?: string[];
  updated_task_ids?: string[];
  updated_snapshots?: Record<string, Record<string, unknown>>;
  /** Size-capped JSON of unsupported fields/samples from the source file. */
  unsupported_stash?: string | null;
  /** JSON ImportChangeSummary: what this import added/moved/removed. */
  change_summary?: string | null;
  /** JSON UpdateReview: the 14 checks and the comparison with the schedule before (1.50.0). */
  update_review?: string | null;
  /** SHA-256 of the uploaded file (1.27.0): warns before importing it twice. */
  file_sha256?: string | null;
  /** The file's data date (status date) for this update (1.49.0). */
  data_date?: string | null;
  /** "Update n": imports kept on the project, counted (1.49.0). */
  update_no?: number | null;
  /** Whose progress this import used (1.49.0). */
  progress_from?: "file" | "app" | null;
  /** The import set the project's status date; undo puts `prev_status_date` back. */
  status_date_set?: boolean | null;
  prev_status_date?: string | null;
};

const calendars: ScheduleCalendar[] = persistentArray<ScheduleCalendar>(
  "schedule_calendars",
  () => []
);
const resources: ScheduleResource[] = persistentArray<ScheduleResource>(
  "schedule_resources",
  () => []
);
const rates: ScheduleResourceRate[] = persistentArray<ScheduleResourceRate>(
  "schedule_resource_rates",
  () => []
);
const assignments: ScheduleAssignment[] = persistentArray<ScheduleAssignment>(
  "schedule_assignments",
  () => []
);
const assignmentDays: ScheduleAssignmentDay[] = persistentArray<ScheduleAssignmentDay>(
  "schedule_assignment_days",
  () => []
);
const batches: ScheduleImportBatch[] = persistentArray<ScheduleImportBatch>(
  "schedule_import_batches",
  () => []
);

function kick() {
  persistGlobal().kick?.();
}

export function listCalendars(projectId: string) {
  return calendars.filter((c) => c.project_id === projectId);
}

export function getCalendar(id: string) {
  return calendars.find((c) => c.id === id) ?? null;
}

export function addCalendar(row: ScheduleCalendar) {
  if (row.working_times != null) syncWorkingTimes(row);
  calendars.push(row);
  kick();
  return row;
}

/**
 * Working times and the fields that follow them (release H): stored pieces
 * cleaned up, the weekday flags and `hours_per_day` in step with them, and
 * exception times only on working exceptions. A calendar without working
 * times is left exactly as given.
 */
export function syncWorkingTimes<T extends Pick<ScheduleCalendar, "weekdays" | "exceptions" | "hours_per_day" | "working_times">>(
  row: T
): T {
  const times = normalizeWeekTimes(row.working_times);
  if (!times) {
    if (row.working_times != null) row.working_times = null;
    return row;
  }
  row.working_times = times;
  row.weekdays = weekdaysFromTimes(times);
  row.hours_per_day = hoursPerDayFromTimes(times) ?? row.hours_per_day;
  row.exceptions = row.exceptions.map((e) => {
    const own = e.working ? normalizeRanges(e.times) : [];
    const { times: _drop, ...rest } = e;
    void _drop;
    return own.length ? { ...rest, times: own } : rest;
  });
  return row;
}

export function updateCalendar(
  id: string,
  patch: Partial<
    Pick<
      ScheduleCalendar,
      | "name"
      | "is_project_calendar"
      | "hours_per_day"
      | "weekdays"
      | "exceptions"
      | "working_times"
    >
  >
) {
  const row = getCalendar(id);
  if (!row) return null;
  if (patch.is_project_calendar) {
    for (const c of calendars) {
      if (c.project_id === row.project_id) c.is_project_calendar = c.id === id;
    }
  }
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  Object.assign(row, defined);
  if (row.working_times != null) syncWorkingTimes(row);
  kick();
  return row;
}

export function removeCalendars(ids: string[]) {
  const set = new Set(ids);
  for (let i = calendars.length - 1; i >= 0; i--) {
    if (set.has(calendars[i]!.id)) calendars.splice(i, 1);
  }
  kick();
}

/**
 * The calendar as engines read it. With working times it carries them
 * (lib/schedule/working-time.ts `TimedWorkCalendar`); without, it is
 * exactly the day-based calendar it always was.
 */
export function workCalendarOf(row: ScheduleCalendar): WorkCalendar {
  return toTimedWorkCalendar(row);
}

export function projectWorkCalendar(projectId: string) {
  const list = listCalendars(projectId);
  const row = projectCalendarOf(list);
  if (!row) return null;
  return workCalendarOf(row);
}

export function taskWorkCalendar(
  projectId: string,
  calendarId: string | null | undefined
) {
  if (calendarId) {
    const row = getCalendar(calendarId);
    if (row) return workCalendarOf(row);
  }
  return projectWorkCalendar(projectId);
}

/** One project-calendar lookup for a Gantt/KPI pass instead of per task. */
export function memoTaskWorkCalendar(projectId: string) {
  const projectCal = projectWorkCalendar(projectId);
  const byId = new Map<string, WorkCalendar>();
  return (calendarId: string | null | undefined): WorkCalendar | null => {
    if (calendarId) {
      let cal = byId.get(calendarId);
      if (!cal) {
        const row = getCalendar(calendarId);
        if (row) {
          cal = workCalendarOf(row);
          byId.set(calendarId, cal);
        }
      }
      if (cal) return cal;
    }
    return projectCal;
  };
}

/** The calendar row a task runs on: its own, else the project's, else the first. */
export function taskCalendarRow(
  projectId: string | null | undefined,
  calendarId: string | null | undefined
): ScheduleCalendar | null {
  if (calendarId) {
    const own = getCalendar(calendarId);
    if (own) return own;
  }
  if (!projectId) return null;
  const list = listCalendars(projectId);
  return projectCalendarOf(list);
}

/** Calendar lookups for one over-allocation pass (each calendar read once). */
export function overallocCalendars(): OverallocCalendars {
  const byId = new Map<string, WorkCalendar | null>();
  const byProject = new Map<string, WorkCalendar | null>();
  const hoursByKey = new Map<string, number | null>();
  let pieces: Map<string, SpreadSegment[]> | null = null;
  return {
    // Split tasks' pieces (few rows: only split tasks have any), read once.
    segments: (task) => (pieces ??= segmentsByTask(null)).get(task.id) ?? null,
    hoursPerDay: (task) => {
      const key = `${task.project_id ?? ""}|${task.calendar_id ?? ""}`;
      if (!hoursByKey.has(key)) {
        hoursByKey.set(key, taskCalendarRow(task.project_id, task.calendar_id)?.hours_per_day ?? null);
      }
      return hoursByKey.get(key) ?? null;
    },
    byId: (id) => {
      if (!byId.has(id)) {
        const row = getCalendar(id);
        byId.set(id, row ? workCalendarOf(row) : null);
      }
      return byId.get(id) ?? null;
    },
    projectDefault: (task) => {
      const pid = task.project_id;
      if (!pid) return null;
      if (!byProject.has(pid)) byProject.set(pid, projectWorkCalendar(pid));
      return byProject.get(pid) ?? null;
    },
  };
}

export function listResources(projectId: string) {
  return resources.filter((r) => r.project_id === projectId);
}

export function listResourcesForProjects(projectIds: string[]) {
  const set = new Set(projectIds);
  return resources.filter((r) => set.has(r.project_id));
}

export function addResource(row: ScheduleResource) {
  resources.push(row);
  kick();
  return row;
}

export function getResource(id: string) {
  return resources.find((r) => r.id === id) ?? null;
}

export function updateResource(id: string, patch: ScheduleResourcePatch) {
  const row = resources.find((r) => r.id === id);
  if (!row) return null;
  const cleaned = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  ) as ScheduleResourcePatch;
  Object.assign(row, cleaned);
  kick();
  return row;
}

export function removeResources(ids: string[]) {
  const set = new Set(ids);
  for (let i = resources.length - 1; i >= 0; i--) {
    if (set.has(resources[i]!.id)) resources.splice(i, 1);
  }
  // The database cascades; keep memory in step so no orphan rate is re-saved.
  for (let i = rates.length - 1; i >= 0; i--) {
    if (set.has(rates[i]!.resource_id)) rates.splice(i, 1);
  }
  kick();
}

// ---------------------------------------------------------------- rate tables

const byDate = (a: { effective_from: string | null }, b: { effective_from: string | null }) =>
  (a.effective_from ?? "").localeCompare(b.effective_from ?? "");

/**
 * A resource's rate rows in one of Project's tables (A by default, 1.40),
 * oldest first ("from the start" leads); "all" = every table.
 */
export function listResourceRates(resourceId: string, table: RateTable | "all" = "A"): ScheduleResourceRate[] {
  return rates
    .filter((r) => r.resource_id === resourceId && (table === "all" || rateTableOf(r.rate_table) === table))
    .sort(byDate);
}

/** Tables B–E a resource has rates in (1.40). */
export function resourceRateTables(resourceId: string): RateTable[] {
  const out = new Set<RateTable>();
  for (const r of rates) if (r.resource_id === resourceId) out.add(rateTableOf(r.rate_table));
  out.delete("A");
  return [...out].sort();
}

export function listProjectResourceRates(projectId: string): ScheduleResourceRate[] {
  return rates.filter((r) => r.project_id === projectId).sort(byDate);
}

/**
 * The rows to show and edit for a resource: its saved rate table, or, when
 * it has none yet, its standard rate as one "from the start" row.
 */
export function effectiveRateRows(resource: ScheduleResource, table: RateTable = "A"): RateInput[] {
  const saved = listResourceRates(resource.id, table);
  if (table !== "A") {
    return saved.map((r) => ({
      effective_from: r.effective_from,
      standard_rate: r.standard_rate,
      overtime_rate: r.overtime_rate ?? null,
    }));
  }
  if (saved.length) {
    return saved.map((r) => ({
      effective_from: r.effective_from,
      standard_rate: r.standard_rate,
      overtime_rate: r.overtime_rate ?? null,
    }));
  }
  return resource.standard_rate != null
    ? [{ effective_from: null, standard_rate: resource.standard_rate, overtime_rate: null }]
    : [];
}

/**
 * Sort rate rows, keep one per date (the last given wins) and make the
 * earliest one apply from the start, so every day has a rate.
 */
export function normalizeRateRows(rows: readonly RateInput[]): RateInput[] {
  const byKey = new Map<string, RateInput>();
  for (const r of rows) {
    if (!Number.isFinite(r.standard_rate) || r.standard_rate < 0) continue;
    const from = r.effective_from ? r.effective_from.slice(0, 10) : null;
    byKey.set(from ?? "", {
      effective_from: from,
      standard_rate: r.standard_rate,
      overtime_rate:
        r.overtime_rate != null && Number.isFinite(r.overtime_rate) && r.overtime_rate >= 0
          ? r.overtime_rate
          : null,
    });
  }
  const out = [...byKey.values()].sort(byDate);
  if (out[0]) out[0] = { ...out[0], effective_from: null };
  return out;
}

/** The standard rate in force on `today` (YYYY-MM-DD), null when there are no rows. */
export function currentStandardRate(rows: readonly RateInput[], today: string): number | null {
  if (!rows.length) return null;
  return rateInForce(rows as readonly RateRow[], today)?.standard_rate ?? null;
}

/**
 * Replace one of a resource's rate tables (A unless given, 1.40). Returns
 * the rows before and after, and the standard rate now in force (callers
 * mirror table A's onto the resource).
 */
export function setResourceRates(
  resource: Pick<ScheduleResource, "id" | "org_id" | "project_id">,
  rows: readonly RateInput[],
  today: string,
  table: RateTable = "A"
) {
  const before = listResourceRates(resource.id, table);
  for (let i = rates.length - 1; i >= 0; i--) {
    const r = rates[i]!;
    if (r.resource_id === resource.id && rateTableOf(r.rate_table) === table) rates.splice(i, 1);
  }
  const after: ScheduleResourceRate[] = normalizeRateRows(rows).map((r) => ({
    id: crypto.randomUUID(),
    org_id: resource.org_id ?? null,
    project_id: resource.project_id,
    resource_id: resource.id,
    effective_from: r.effective_from,
    standard_rate: r.standard_rate,
    overtime_rate: r.overtime_rate ?? null,
    ...(table !== "A" ? { rate_table: table } : {}),
  }));
  rates.push(...after);
  kick();
  return { before, after, current: currentStandardRate(after, today) };
}

/**
 * Set the standard rate in force on `today` (the single "Rate" a caller
 * edits without the table): that row changes, the others stay. A resource
 * with no rows gets one from the start; null clears the table.
 */
export function setRateInForce(resource: ScheduleResource, value: number | null, today: string) {
  if (value == null) return setResourceRates(resource, [], today);
  const rows = normalizeRateRows(effectiveRateRows(resource));
  if (!rows.length) {
    return setResourceRates(resource, [{ effective_from: null, standard_rate: value, overtime_rate: null }], today);
  }
  const hit = rateInForce(rows as RateRow[], today) as RateInput | null;
  return setResourceRates(
    resource,
    rows.map((r) => (r === hit ? { ...r, standard_rate: value } : r)),
    today
  );
}

/** True when two rate tables say the same thing. */
export function sameRateRows(a: readonly RateInput[], b: readonly RateInput[]) {
  const key = (rows: readonly RateInput[]) =>
    JSON.stringify(
      normalizeRateRows(rows).map((r) => [r.effective_from, r.standard_rate, r.overtime_rate ?? null])
    );
  return key(a) === key(b);
}

/** Add rate rows as they are (imports and restores; ids are new). */
export function addResourceRates(rows: ScheduleResourceRate[]) {
  if (!rows.length) return;
  rates.push(...rows);
  kick();
}

/**
 * Give a new resource (import, restore) its rate table: the rows given, or
 * else its standard rate as one row from the start.
 */
export function seedResourceRates(
  resource: Pick<ScheduleResource, "id" | "org_id" | "project_id" | "standard_rate">,
  rows?: readonly RateInput[] | null,
  /** Tables B–E (1.40); absent = A, which falls back to the standard rate. */
  table: RateTable = "A"
) {
  const list: readonly RateInput[] = rows?.length
    ? rows
    : table === "A" && resource.standard_rate != null && Number.isFinite(resource.standard_rate)
      ? [{ effective_from: null, standard_rate: resource.standard_rate, overtime_rate: null }]
      : [];
  const added = normalizeRateRows(list).map((r) => ({
    id: crypto.randomUUID(),
    org_id: resource.org_id ?? null,
    project_id: resource.project_id,
    resource_id: resource.id,
    effective_from: r.effective_from,
    standard_rate: r.standard_rate,
    overtime_rate: r.overtime_rate ?? null,
    ...(table !== "A" ? { rate_table: table } : {}),
  }));
  addResourceRates(added);
  return added;
}

/** A file's rate tables B–E for a new resource (imports, 1.40). */
export function seedOtherRateTables(
  resource: Pick<ScheduleResource, "id" | "org_id" | "project_id" | "standard_rate">,
  tables: Partial<Record<"B" | "C" | "D" | "E", readonly { effectiveFrom: string | null; standardRate: number; overtimeRate: number | null }[]>> | undefined
) {
  for (const [t, rows] of Object.entries(tables ?? {})) {
    if (!rows?.length) continue;
    seedResourceRates(
      resource,
      rows.map((x) => ({ effective_from: x.effectiveFrom, standard_rate: x.standardRate, overtime_rate: x.overtimeRate })),
      rateTableOf(t)
    );
  }
}

const FIRST_RATE_FLAG = "backfill.schedule_resource_rates";

/** Deterministic id for a resource's backfilled first rate row. */
export const firstRateRowId = (resourceId: string) => `rate0-${resourceId}`;

/**
 * One-time move to rate tables (1.7.0): each resource with a standard rate
 * and no rate rows gets that rate as its first row ("from the start").
 * Only adds rows; nothing existing is changed. Ids are deterministic, so a
 * second worker running it at the same time writes the same rows.
 */
export function backfillFirstResourceRates(opts?: { force?: boolean }): { inserted: number } {
  if (!opts?.force && isSeeded(FIRST_RATE_FLAG)) return { inserted: 0 };
  const have = new Set(rates.map((r) => r.resource_id));
  const ids = new Set(rates.map((r) => r.id));
  let inserted = 0;
  for (const res of resources) {
    if (res.standard_rate == null || !Number.isFinite(res.standard_rate)) continue;
    if (have.has(res.id) || ids.has(firstRateRowId(res.id))) continue;
    rates.push({
      id: firstRateRowId(res.id),
      org_id: res.org_id ?? null,
      project_id: res.project_id,
      resource_id: res.id,
      effective_from: null,
      standard_rate: res.standard_rate,
      overtime_rate: null,
    });
    inserted += 1;
  }
  if (inserted) kick();
  markSeeded(FIRST_RATE_FLAG);
  return { inserted };
}

export function listAssignments(projectId: string, taskId?: string) {
  return assignments.filter(
    (a) => a.project_id === projectId && (!taskId || a.task_id === taskId)
  );
}

export function listAssignmentsForProjects(projectIds: string[]) {
  const set = new Set(projectIds);
  return assignments.filter((a) => set.has(a.project_id));
}

export function addAssignment(row: ScheduleAssignment) {
  assignments.push(row);
  kick();
  return row;
}

/**
 * Replace a task's assignments. A resource that stays keeps its row (id,
 * contour and typed days); rows for resources no longer given are removed
 * with their typed days.
 */
export function setTaskAssignments(
  projectId: string,
  taskId: string,
  rows: {
    resource_id: string;
    units: number;
    work_hours?: number | null;
    overtime_hours?: number | null;
    rate_table?: RateTable | null;
  }[]
) {
  const existing = new Map<string, ScheduleAssignment>();
  for (const a of assignments) {
    if (a.task_id === taskId && !existing.has(a.resource_id)) existing.set(a.resource_id, a);
  }
  const kept = new Set<ScheduleAssignment>();
  const created: ScheduleAssignment[] = [];
  for (const r of rows) {
    const prev = existing.get(r.resource_id);
    if (prev && !kept.has(prev)) {
      prev.units = r.units;
      prev.work_hours = r.work_hours ?? null;
      // Overtime stays unless the row says otherwise (the drawer sends it).
      if (r.overtime_hours !== undefined) prev.overtime_hours = r.overtime_hours || null;
      // Likewise the rate table (1.40): A is stored as none.
      if (r.rate_table !== undefined) {
        if (r.rate_table && r.rate_table !== "A") prev.rate_table = r.rate_table;
        else delete prev.rate_table;
      }
      kept.add(prev);
      created.push(prev);
      continue;
    }
    const row: ScheduleAssignment = {
      id: crypto.randomUUID(),
      project_id: projectId,
      task_id: taskId,
      resource_id: r.resource_id,
      units: r.units,
      work_hours: r.work_hours ?? null,
      ...(r.overtime_hours ? { overtime_hours: r.overtime_hours } : {}),
      ...(r.rate_table && r.rate_table !== "A" ? { rate_table: r.rate_table } : {}),
    };
    created.push(row);
  }
  const removed = new Set<string>();
  for (let i = assignments.length - 1; i >= 0; i--) {
    const a = assignments[i]!;
    if (a.task_id === taskId && !kept.has(a)) {
      removed.add(a.id);
      assignments.splice(i, 1);
    }
  }
  dropDaysFor(removed);
  for (const row of created) if (!kept.has(row)) assignments.push(row);
  kick();
  return created;
}

/**
 * setTaskAssignments(project, task, []) for many tasks in one pass (match
 * import, 1.27.0): their assignments and typed days go.
 */
export function clearTaskAssignments(taskIds: ReadonlySet<string>) {
  if (!taskIds.size) return;
  const removed = new Set<string>();
  for (let i = assignments.length - 1; i >= 0; i--) {
    const a = assignments[i]!;
    if (taskIds.has(a.task_id)) removed.add(a.id);
  }
  if (!removed.size) return;
  const keep = assignments.filter((a) => !removed.has(a.id));
  assignments.length = 0;
  for (let i = 0; i < keep.length; i += 10_000) assignments.push(...keep.slice(i, i + 10_000));
  dropDaysFor(removed);
  kick();
}

export function removeAssignments(ids: string[]) {
  const set = new Set(ids);
  for (let i = assignments.length - 1; i >= 0; i--) {
    if (set.has(assignments[i]!.id)) assignments.splice(i, 1);
  }
  dropDaysFor(set);
  kick();
}

export function getAssignment(id: string) {
  return assignments.find((a) => a.id === id) ?? null;
}

/** Change an assignment's hours, contour, units or overtime in place. */
export function updateAssignment(
  id: string,
  patch: Partial<Pick<ScheduleAssignment, "work_hours" | "contour" | "units" | "overtime_hours">>
) {
  const row = getAssignment(id);
  if (!row) return null;
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) (row as Record<string, unknown>)[k] = v;
  }
  kick();
  return row;
}

// ------------------------------------------------------- typed days (timephased)

function dropDaysFor(assignmentIds: ReadonlySet<string>) {
  if (!assignmentIds.size) return;
  // One filter, not a splice per row (a big re-import drops thousands).
  const keep = assignmentDays.filter((d) => !assignmentIds.has(d.assignment_id));
  if (keep.length === assignmentDays.length) return;
  assignmentDays.length = 0;
  for (let i = 0; i < keep.length; i += 10_000) assignmentDays.push(...keep.slice(i, i + 10_000));
}

const dayHours = (d: ScheduleAssignmentDay): DayHours => ({
  date: d.date.slice(0, 10),
  hours: d.hours,
  overtime_hours: d.overtime_hours ?? null,
});

/** Typed days by assignment id, oldest first. */
export function assignmentDaysByAssignment(projectIds: readonly string[]): Map<string, DayHours[]> {
  const set = new Set(projectIds);
  const out = new Map<string, DayHours[]>();
  for (const d of assignmentDays) {
    if (!set.has(d.project_id)) continue;
    const list = out.get(d.assignment_id) ?? [];
    list.push(dayHours(d));
    out.set(d.assignment_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

export function listAssignmentDays(assignmentId: string): DayHours[] {
  return assignmentDays
    .filter((d) => d.assignment_id === assignmentId)
    .map(dayHours)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Rows for a project's typed days (snapshots and restores). */
export function listProjectAssignmentDays(projectId: string): ScheduleAssignmentDay[] {
  return assignmentDays.filter((d) => d.project_id === projectId);
}

/**
 * Replace an assignment's typed days (an empty list clears them: "Reset
 * to contour"). One row per date; the last given wins.
 */
export function setAssignmentDays(
  assignment: Pick<ScheduleAssignment, "id" | "org_id" | "project_id">,
  days: readonly DayHours[],
  /** The assignment was just made and has no days yet: skip the scan for old ones. */
  opts?: { fresh?: boolean }
) {
  if (!opts?.fresh) {
    for (let i = assignmentDays.length - 1; i >= 0; i--) {
      if (assignmentDays[i]!.assignment_id === assignment.id) assignmentDays.splice(i, 1);
    }
  }
  const byDate = new Map<string, DayHours>();
  for (const d of days) byDate.set(d.date.slice(0, 10), d);
  for (const d of [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    assignmentDays.push({
      id: crypto.randomUUID(),
      org_id: assignment.org_id ?? null,
      project_id: assignment.project_id,
      assignment_id: assignment.id,
      date: d.date.slice(0, 10),
      hours: d.hours,
      overtime_hours: d.overtime_hours ?? null,
    });
  }
  kick();
}

/** Attach typed days so the rows can go straight into the timephased engine. */
export function withTypedDays(
  rows: readonly ScheduleAssignment[],
  projectIds?: readonly string[]
): TimephasedAssignment[] {
  const ids = projectIds ?? [...new Set(rows.map((r) => r.project_id))];
  const byId = assignmentDaysByAssignment(ids);
  return rows.map((a) => ({ ...a, days: byId.get(a.id) ?? null }));
}

export function addImportBatch(row: ScheduleImportBatch) {
  batches.unshift(row);
  kick();
  return row;
}

export function lastImportBatch(projectId: string) {
  return (
    batches.find((b) => b.project_id === projectId && !b.undone_at) ?? null
  );
}

export function markBatchUndone(id: string) {
  const row = batches.find((b) => b.id === id);
  if (!row || row.undone_at) return null;
  row.undone_at = new Date().toISOString();
  kick();
  return row;
}

export function listImportBatches(projectId: string) {
  return batches.filter((b) => b.project_id === projectId);
}

/** Newest-first org (or project-scoped) import history for the Centre. */
export function listRecentImportBatches(opts: {
  orgId: string;
  projectIds?: readonly string[] | null;
  limit?: number;
}) {
  const limit = opts.limit ?? 25;
  const projectSet = opts.projectIds ? new Set(opts.projectIds) : null;
  const out: ScheduleImportBatch[] = [];
  for (const b of batches) {
    if (b.org_id !== opts.orgId) continue;
    if (projectSet && !projectSet.has(b.project_id)) continue;
    out.push(b);
    if (out.length >= limit) break;
  }
  return out;
}

/** Live (not undone) import of this exact file into the project, if any. */
export function findImportBatchBySha(projectId: string, sha256: string) {
  if (!sha256) return null;
  return (
    listImportBatches(projectId).find(
      (b) => b.file_sha256 === sha256 && !b.undone_at
    ) ?? null
  );
}
