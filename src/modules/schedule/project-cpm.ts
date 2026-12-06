/**
 * The project's critical path: the one CPM the Gantt, formula fields
 * ([Total Slack], [Free Slack], [Critical]), the project header, reports and
 * the dependency graph all show (inputs: lib/schedule/cpm-inputs.ts). Each
 * task counts working days on its own calendar and tasks on different
 * calendars meet through dates (1.32.0), so float is right on programmes
 * with 5-, 6- and 7-day crews.
 */
import type { CpmOptions, CpmResult, CpmTask } from "@/lib/schedule/cpm";
import { cpmFull, updateCpm, type CpmState } from "@/lib/schedule/cpm-graph";
import {
  scheduleCpmInput,
  type CpmCalendarContext,
  type CpmLookups,
  type CpmSourceTask,
} from "@/lib/schedule/cpm-inputs";
import type { WorkCalendar } from "@/lib/working-days";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { memoTaskWorkCalendar, taskCalendarRow } from "@/modules/schedule/import/store";
import type { Task } from "@/modules/tasks/store";

// Client components reach this file (the projects list and roadmap boards
// import lib/dashboard/kpis.ts), so it imports no store that opens the
// database: hours per day come from the calendar rows directly, as
// `taskHoursPerDay` (part-day-server.ts) reads them.
const DEFAULT_HPD = 8;

function hoursOfRow(projectId: string, calendarId: string | null | undefined): number | null {
  const h = taskCalendarRow(projectId, calendarId)?.hours_per_day;
  return typeof h === "number" && h > 0 ? h : null;
}

/** Hours per day on the project's calendar (8 when unset): `projectHoursPerDay`. */
function projectHours(projectId: string): number {
  return hoursOfRow(projectId, null) ?? DEFAULT_HPD;
}

/**
 * Each worker keeps the last CPM state of its most recently used projects,
 * so the next calculation re-propagates only from the tasks that changed
 * (`updateCpm`: always the same results as a full pass, tested). About
 * 1.2 MiB per 5,000-task project.
 */
const STATES_KEY = Symbol.for("pm-tu.project-cpm.states");
const MAX_STATES = 16;

function states(): Map<string, CpmState> {
  const g = globalThis as typeof globalThis & { [STATES_KEY]?: Map<string, CpmState> };
  return (g[STATES_KEY] ??= new Map());
}

/**
 * `keep`: "always" stores the new state (the Gantt and formula fields pass
 * the project's whole task list); "same" reuses a kept state only for the
 * same list of tasks and never replaces it with a different list (a
 * summary's subtree on the roadmap, several projects on a master).
 */
function cpmFor(projectId: string, input: CpmTask[], opts: CpmOptions, keep: "always" | "same"): CpmResult[] {
  const map = states();
  const prev = map.get(projectId);
  if (keep === "same" && prev && !sameRows(prev, input)) return cpmFull(input, opts).results.slice();
  const state = prev ? updateCpm(prev, input, opts) : cpmFull(input, opts);
  map.delete(projectId);
  map.set(projectId, state);
  while (map.size > MAX_STATES) map.delete(map.keys().next().value!);
  // A fresh array: callers may sort or filter it; result objects are read-only.
  return state.results.slice();
}

function sameRows(state: CpmState, input: readonly CpmTask[]): boolean {
  const rows = state.graph.rows;
  if (rows.length !== input.length) return false;
  for (let i = 0; i < input.length; i++) if (state.graph.ids[rows[i]!] !== input[i]!.id) return false;
  return true;
}

/** Drop kept CPM state (tests; a project deleted). */
export function forgetProjectCpm(projectId?: string) {
  if (projectId) states().delete(projectId);
  else states().clear();
}

/** Hours per day by calendar id, as `taskHoursPerDay` (own calendar row, else the project's; 8 when unset). */
function memoHoursPerDay(projectId: string) {
  const byId = new Map<string, number>();
  const project = projectHours(projectId);
  return (calendarId: string | null | undefined): number => {
    if (!calendarId) return project;
    let h = byId.get(calendarId);
    if (h == null) {
      h = hoursOfRow(projectId, calendarId) ?? project;
      byId.set(calendarId, h);
    }
    return h;
  };
}

/** The calendar lookups the project's critical path uses. */
export function projectCpmLookups(
  projectId: string,
  contractDeadlines: Readonly<Record<string, string>> | null
): CpmLookups {
  const calFor = memoTaskWorkCalendar(projectId);
  return {
    calendarFor: (id) => calFor(id),
    hoursPerDayFor: memoHoursPerDay(projectId),
    lagHoursPerDay: projectHours(projectId),
    contractDeadlines,
  };
}

/**
 * The project's critical path for its tasks (live tasks; cancelled and N/A
 * ones are left out). One result per task in the CPM, in task order.
 */
export function projectCpm(
  projectId: string,
  tasks: readonly Task[],
  contractDeadlines: Readonly<Record<string, string>>,
  opts?: { keep?: "always" | "same" }
): CpmResult[] {
  const input = scheduleCpmInput(tasks, projectCpmLookups(projectId, contractDeadlines));
  return cpmFor(projectId, input.tasks, input, opts?.keep ?? "always");
}

/**
 * Ids of critical tasks: the Gantt's critical path, for the project header,
 * dashboards and reports. `tasks` is usually the project's task list; a
 * subset (a summary's subtree) is worked out on its own.
 */
export function projectCriticalIds(
  tasks: readonly Task[],
  contractDeadlines?: Readonly<Record<string, string>> | null
): Set<string> {
  const projectId = tasks[0]?.project_id;
  if (!projectId) return new Set();
  const cpm = projectCpm(projectId, tasks, contractDeadlines ?? contractDeadlineDates(tasks as Task[]), { keep: "same" });
  const out = new Set<string>();
  for (const r of cpm) if (r.critical) out.add(r.id);
  return out;
}

/**
 * The calendars a project's tasks name, with hours and contract deadlines,
 * for the browser to run the same critical path (`cpmLookupsFrom`).
 */
export function projectCpmContext(projectId: string, tasks: readonly CpmSourceTask[]): CpmCalendarContext {
  const calFor = memoTaskWorkCalendar(projectId);
  const hoursFor = memoHoursPerDay(projectId);
  const calendars: Record<string, WorkCalendar> = {};
  const hours: Record<string, number> = {};
  for (const t of tasks) {
    const id = t.calendar_id;
    if (!id || calendars[id]) continue;
    const cal = calFor(id);
    if (cal) calendars[id] = cal;
    hours[id] = hoursFor(id);
  }
  const lookups = projectCpmLookups(projectId, contractDeadlineDates(tasks as Task[]));
  return {
    calendars,
    hours,
    project: calFor(null),
    projectHours: lookups.lagHoursPerDay ?? 8,
    contractDeadlines: { ...(lookups.contractDeadlines ?? {}) },
  };
}
