/**
 * A project's schedule as the checks read it (1.50.0): tasks with their
 * float from the project's critical path (the one the Gantt shows), links,
 * the baseline, the status date and the critical path test.
 *
 * Server only: reads the task, calendar, baseline and assignment stores.
 */
import { computeCpmFast } from "@/lib/schedule/cpm-graph";
import type { CpmResult, CpmTask } from "@/lib/schedule/cpm";
import { cpmDayAxis } from "@/lib/schedule/cpm-calendars";
import { inactiveForCpm, scheduleCpmInput, zeroLengthMilestone } from "@/lib/schedule/cpm-inputs";
import { tzDateIso } from "@/lib/schedule/progress";
import { shiftIsoDay, workingDaysBetween } from "@/lib/working-days";
import { getProject } from "@/modules/projects/store";
import { baselineInSlot, latestBaselineOf } from "@/modules/schedule/baselines";
import { baselineSlotLabel } from "@/modules/schedule/baselines-shared";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { listAssignments, memoTaskWorkCalendar } from "@/modules/schedule/import/store";
import { projectCpmLookups } from "@/modules/schedule/project-cpm";
import type {
  CriticalPathTest,
  LinkType,
  QualityLink,
  QualitySnapshot,
  QualityTask,
} from "@/modules/schedule/quality/types";
import { listTasks, type Task } from "@/modules/tasks/store";

/** Working days the critical path test adds (long enough to clear any float). */
export const CP_TEST_DELAY = 100;

const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : null);

function isComplete(t: Task): boolean {
  return Boolean(t.actual_finish) || t.status === "done" || (t.progress ?? 0) >= 100;
}

/**
 * Each task's finish day in a CPM run: the last working day it takes, or
 * for a milestone the day it sits on.
 */
function cpmFinishDays(origin: string, tasks: readonly CpmTask[], results: readonly CpmResult[]): Map<string, string> {
  const byId = new Map(results.map((r) => [r.id, r]));
  const out = new Map<string, string>();
  // One axis per calendar (calendars are shared objects).
  const axes = new Map<unknown, (i: number) => string>();
  for (const t of tasks) {
    const r = byId.get(t.id);
    if (!r || !Number.isFinite(r.es) || !Number.isFinite(r.ef)) continue;
    const i = t.milestone || r.ef <= r.es ? Math.floor(r.es) : Math.max(Math.ceil(r.es), Math.ceil(r.ef - 1e-9) - 1);
    const cal = t.calendar ?? null;
    let at = axes.get(cal);
    if (!at) axes.set(cal, (at = cpmDayAxis(origin, cal)));
    out.set(t.id, at(i));
  }
  return out;
}

const calDays = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * Add a long delay to the first unfinished critical task and run the
 * critical path again: the project finish should move back by about as much.
 */
export function criticalPathTest(
  input: { tasks: CpmTask[]; origin: string | null },
  results: readonly CpmResult[],
  eligible: (id: string) => { name: string } | null,
  delay = CP_TEST_DELAY
): CriticalPathTest | null {
  const origin = input.origin;
  if (!origin) return null;
  const byId = new Map(results.map((r) => [r.id, r]));
  let pick: { task: CpmTask; es: number; name: string } | null = null;
  for (const t of input.tasks) {
    if (t.milestone || !(t.duration_days > 0)) continue;
    const r = byId.get(t.id);
    if (!r?.critical || !Number.isFinite(r.es)) continue;
    const info = eligible(t.id);
    if (!info) continue;
    if (!pick || r.es < pick.es) pick = { task: t, es: r.es, name: info.name };
  }
  if (!pick) return null;
  const beforeDays = cpmFinishDays(origin, input.tasks, results);
  let before: string | null = null;
  for (const d of beforeDays.values()) if (!before || d > before) before = d;
  if (!before) return null;
  const delayed = input.tasks.map((t) =>
    t === pick!.task ? { ...t, duration_days: t.duration_days + delay } : t
  );
  const afterDays = cpmFinishDays(origin, delayed, computeCpmFast(delayed, { origin }));
  // The tasks that end the project: one of them must move. Another task
  // overtaking a pinned finish (a hard constraint) doesn't count.
  let moved = -Infinity;
  let after = before;
  for (const [id, d] of beforeDays) {
    if (d !== before) continue;
    const a = afterDays.get(id);
    if (!a) continue;
    const m = calDays(d, a);
    if (m > moved) {
      moved = m;
      after = a;
    }
  }
  if (!Number.isFinite(moved)) return null;
  return {
    taskId: pick.task.id,
    taskName: pick.name,
    delayDays: delay,
    finishBefore: before,
    finishAfter: after,
    movedDays: moved,
    // A working-day delay spans at least as many calendar days; a calendar
    // change on the way can lose a weekend or so.
    pass: moved >= Math.floor(delay * 0.9),
  };
}

export function scheduleSnapshot(
  projectId: string,
  opts: { statusDate?: string | null; statusDateFrom?: QualitySnapshot["statusDateFrom"] } = {}
): QualitySnapshot {
  const project = getProject(projectId);
  const tasks = listTasks(projectId).filter((t) => !inactiveForCpm(t));
  const ids = new Set(tasks.map((t) => t.id));
  const parents = new Set<string>();
  for (const t of tasks) if (t.parent_id && ids.has(t.parent_id)) parents.add(t.parent_id);

  const input = scheduleCpmInput(tasks, projectCpmLookups(projectId, contractDeadlineDates(tasks)));
  const results = computeCpmFast(input.tasks, input);
  const cpmById = new Map(results.map((r) => [r.id, r]));
  const durationById = new Map(input.tasks.map((t) => [t.id, t.duration_days]));

  const baseline = baselineInSlot(projectId, 0) ?? latestBaselineOf(projectId);
  const baselineTasks = new Map((baseline?.tasks ?? []).map((b) => [b.id, b]));
  let baselineFinish: string | null = null;
  for (const b of baseline?.tasks ?? []) {
    const f = day(b.end_date);
    if (f && (!baselineFinish || f > baselineFinish)) baselineFinish = f;
  }
  const withResources = new Set(listAssignments(projectId).map((a) => a.task_id));

  const out: QualityTask[] = [];
  const links: QualityLink[] = [];
  let finish: string | null = null;
  for (const t of tasks) {
    const r = cpmById.get(t.id);
    const b = baselineTasks.get(t.id);
    const complete = isComplete(t);
    const summary = parents.has(t.id);
    const q: QualityTask = {
      id: t.id,
      uid: t.import_uid ?? null,
      name: t.title,
      wbs: t.wbs_code ?? null,
      parent: t.parent_id && ids.has(t.parent_id) ? t.parent_id : null,
      summary,
      milestone: zeroLengthMilestone(t),
      start: day(t.start_date),
      finish: day(t.end_date),
      actualStart: day(t.actual_start),
      actualFinish: day(t.actual_finish),
      progress: t.progress ?? 0,
      complete,
      started: complete || Boolean(t.actual_start) || (t.progress ?? 0) > 0 || t.status === "in_progress",
      duration: durationById.get(t.id) ?? 0,
      constraint: t.constraint_type && t.constraint_type !== "ASAP" ? t.constraint_type : null,
      constraintDate: day(t.constraint_date),
      float: r && Number.isFinite(r.slack) ? r.slack : null,
      critical: Boolean(r?.critical),
      baselineStart: day(b?.start_date),
      baselineFinish: day(b?.end_date),
      hasResources: withResources.has(t.id),
    };
    out.push(q);
    if (!summary && q.finish && (!finish || q.finish > finish)) finish = q.finish;
    for (const d of t.dependencies ?? []) {
      if (!ids.has(d.depends_on_task_id)) continue;
      links.push({
        pred: d.depends_on_task_id,
        succ: t.id,
        type: (d.type ?? "FS") as LinkType,
        lag: d.lag_days ?? 0,
      });
    }
  }

  const statusDate =
    day(opts.statusDate) ?? day(project?.status_date) ?? tzDateIso();
  const statusDateFrom: QualitySnapshot["statusDateFrom"] =
    opts.statusDate ? (opts.statusDateFrom ?? "update") : project?.status_date ? "project" : "today";
  const projectCal = memoTaskWorkCalendar(projectId)(null);
  const remainingDays = finish ? workingDaysBetween(statusDate, shiftIsoDay(finish, 1), projectCal) : null;
  const finishFloatDays =
    finish && baselineFinish ? workingDaysBetween(finish, baselineFinish, projectCal) : null;

  const byId = new Map(out.map((t) => [t.id, t]));
  // "What if it slipped": links place manual tasks here, or their fixed dates would hide the slip.
  const logic = scheduleCpmInput(tasks, projectCpmLookups(projectId, contractDeadlineDates(tasks)), { logicOnly: true });
  const cpTest = criticalPathTest(logic, computeCpmFast(logic.tasks, logic), (id) => {
    const t = byId.get(id);
    return t && !t.summary && !t.complete ? { name: t.name } : null;
  });

  return {
    statusDate,
    statusDateFrom,
    baselineName: baseline ? (baseline.slot != null ? baselineSlotLabel(baseline.slot) : baseline.name) : null,
    resourceLoaded: withResources.size > 0,
    tasks: out,
    links,
    finish,
    baselineFinish,
    remainingDays,
    finishFloatDays,
    cpTest,
  };
}
