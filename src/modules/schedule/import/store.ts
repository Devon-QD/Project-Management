import { persistGlobal, persistentArray } from "@/lib/persistence/state";
import type { OverallocCalendars } from "@/lib/schedule/overallocation";
import { toWorkCalendar, type WorkCalendar } from "@/lib/working-days";

export type ScheduleCalendar = {
  id: string;
  org_id?: string | null;
  project_id: string;
  msp_uid: number | null;
  name: string;
  is_project_calendar: boolean;
  hours_per_day: number;
  weekdays: { day: number; working: boolean }[];
  exceptions: { date: string; name: string; working: boolean }[];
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
  >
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
};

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
};

const calendars: ScheduleCalendar[] = persistentArray<ScheduleCalendar>(
  "schedule_calendars",
  () => []
);
const resources: ScheduleResource[] = persistentArray<ScheduleResource>(
  "schedule_resources",
  () => []
);
const assignments: ScheduleAssignment[] = persistentArray<ScheduleAssignment>(
  "schedule_assignments",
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
  calendars.push(row);
  kick();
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
  Object.assign(row, patch);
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

export function workCalendarOf(row: ScheduleCalendar): WorkCalendar {
  return toWorkCalendar(row);
}

export function projectWorkCalendar(projectId: string) {
  const list = listCalendars(projectId);
  const row = list.find((c) => c.is_project_calendar) ?? list[0] ?? null;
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

/** Calendar lookups for one over-allocation pass (each calendar read once). */
export function overallocCalendars(): OverallocCalendars {
  const byId = new Map<string, WorkCalendar | null>();
  const byProject = new Map<string, WorkCalendar | null>();
  return {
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
  kick();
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

export function setTaskAssignments(
  projectId: string,
  taskId: string,
  rows: { resource_id: string; units: number; work_hours?: number | null }[]
) {
  for (let i = assignments.length - 1; i >= 0; i--) {
    if (assignments[i]!.task_id === taskId) assignments.splice(i, 1);
  }
  const created: ScheduleAssignment[] = [];
  for (const r of rows) {
    const row: ScheduleAssignment = {
      id: crypto.randomUUID(),
      project_id: projectId,
      task_id: taskId,
      resource_id: r.resource_id,
      units: r.units,
      work_hours: r.work_hours ?? null,
    };
    assignments.push(row);
    created.push(row);
  }
  kick();
  return created;
}

export function removeAssignments(ids: string[]) {
  const set = new Set(ids);
  for (let i = assignments.length - 1; i >= 0; i--) {
    if (set.has(assignments[i]!.id)) assignments.splice(i, 1);
  }
  kick();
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
