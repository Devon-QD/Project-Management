import { persistGlobal, persistentArray, touch } from "@/lib/persistence/state";
import {
  fitSegmentsToDates,
  sameSegments,
  segmentDayTest,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { getAssignment, memoTaskWorkCalendar } from "@/modules/schedule/import/store";
import {
  clearScenarioSegments,
  listTaskSegments,
  segmentsByTask,
} from "@/modules/schedule/segments-store";
import { normalizeTime } from "@/lib/schedule/part-day";
import { getTask } from "@/modules/tasks/store";

export type ScheduleScenario = {
  id: string;
  org_id: string;
  project_id: string | null;
  master_id: string | null;
  name: string;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type ScheduleScenarioDate = {
  id: string;
  org_id?: string | null;
  scenario_id: string;
  task_id: string;
  start_date: string;
  end_date: string | null;
  /**
   * Levelling by the hour (1.42): the draft sets the task's times too
   * (`times_set`), null being the start or end of the working day. Without
   * it the task keeps its times.
   */
  times_set?: boolean | null;
  start_time?: string | null;
  end_time?: string | null;
};

/** Overtime a draft proposes for one assignment ("Recover the finish"). */
export type ScheduleScenarioOvertime = {
  id: string;
  org_id?: string | null;
  project_id: string;
  scenario_id: string;
  task_id: string;
  assignment_id: string;
  overtime_hours: number;
  /** Hours to save with it when the assignment has none stored. */
  work_hours?: number | null;
};

export type ScenarioOverlay = {
  task_id: string;
  start: string;
  finish: string | null;
  storedStart: string | null;
  storedFinish: string | null;
  /** The draft sets times (1.42): these replace the task's on Apply. */
  timesSet?: boolean;
  startTime?: string | null;
  finishTime?: string | null;
  wouldMove: boolean;
  /**
   * The task's pieces at the draft dates: the draft's own (levelling split
   * it), else its stored pieces moved with it. Absent when not split.
   */
  segments?: TaskSegment[];
  /** The draft splits the task (or changes its pauses): Apply sets these pieces. */
  draftSegments?: boolean;
  /** Overtime the draft plans on this task's assignments (Apply sets it). */
  overtime?: {
    assignment_id: string;
    resource_id: string;
    before: number;
    after: number;
    work_hours: number | null;
  }[];
};

const scenarios: ScheduleScenario[] = persistentArray<ScheduleScenario>(
  "schedule_scenarios",
  () => []
);
const dates: ScheduleScenarioDate[] = persistentArray<ScheduleScenarioDate>(
  "schedule_scenario_dates",
  () => []
);
const overtimeRows: ScheduleScenarioOvertime[] = persistentArray<ScheduleScenarioOvertime>(
  "schedule_scenario_overtime",
  () => []
);

function kick() {
  touch("schedule_scenarios");
  touch("schedule_scenario_dates");
  touch("schedule_scenario_overtime");
  persistGlobal().kick?.();
}

function nowIso() {
  return new Date().toISOString();
}

function toIsoDate(value: string | Date | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

export function listScenarioDates(scenarioId: string) {
  return dates.filter((d) => d.scenario_id === scenarioId);
}

export function getDraftScenario(input: {
  org_id: string;
  project_id?: string | null;
  master_id?: string | null;
}) {
  return (
    scenarios.find(
      (s) =>
        s.org_id === input.org_id &&
        (input.master_id
          ? s.master_id === input.master_id
          : s.project_id === input.project_id && !s.master_id)
    ) ?? null
  );
}

export function ensureDraftScenario(input: {
  org_id: string;
  project_id?: string | null;
  master_id?: string | null;
  created_by: string;
  /** Shown in reports ("what-if overlay “Resource levelling”"). */
  name?: string;
}): ScheduleScenario {
  const existing = getDraftScenario(input);
  if (existing) return existing;
  const ts = nowIso();
  const row: ScheduleScenario = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id ?? null,
    master_id: input.master_id ?? null,
    name: input.name?.trim() || "What-if",
    created_by: input.created_by,
    created_at: ts,
    updated_at: ts,
  };
  scenarios.push(row);
  kick();
  return row;
}

export function setScenarioDate(input: {
  scenario_id: string;
  task_id: string;
  start_date: string;
  end_date: string | null;
  /** Times to set with the dates (1.42); absent = the task keeps its own. */
  start_time?: string | null;
  end_time?: string | null;
}) {
  const scenario = scenarios.find((s) => s.id === input.scenario_id);
  if (!scenario) return null;
  const start = toIsoDate(input.start_date);
  const end = toIsoDate(input.end_date);
  if (!start) return null;
  const timed = input.start_time !== undefined || input.end_time !== undefined;
  const times = timed
    ? { times_set: true, start_time: normalizeTime(input.start_time), end_time: normalizeTime(input.end_time) }
    : { times_set: null, start_time: null, end_time: null };
  const existing = dates.find(
    (d) => d.scenario_id === input.scenario_id && d.task_id === input.task_id
  );
  if (existing) {
    existing.start_date = start;
    existing.end_date = end;
    Object.assign(existing, times);
    existing.org_id = existing.org_id ?? scenario.org_id;
  } else {
    dates.push({
      id: crypto.randomUUID(),
      org_id: scenario.org_id,
      scenario_id: input.scenario_id,
      task_id: input.task_id,
      start_date: start,
      end_date: end,
      ...times,
    });
  }
  scenario.updated_at = nowIso();
  kick();
  return listScenarioDates(input.scenario_id);
}

/** Overtime rows a draft holds. */
export function listScenarioOvertime(scenarioId: string) {
  return overtimeRows.filter((r) => r.scenario_id === scenarioId);
}

/** Set the overtime a draft plans for one assignment (one row per assignment). */
export function setScenarioOvertime(input: {
  scenario_id: string;
  project_id: string;
  task_id: string;
  assignment_id: string;
  overtime_hours: number;
  work_hours?: number | null;
}) {
  const scenario = scenarios.find((s) => s.id === input.scenario_id);
  if (!scenario) return null;
  const hours = Number.isFinite(input.overtime_hours) && input.overtime_hours > 0 ? input.overtime_hours : 0;
  const existing = overtimeRows.find(
    (r) => r.scenario_id === input.scenario_id && r.assignment_id === input.assignment_id
  );
  if (existing) {
    existing.overtime_hours = hours;
    existing.work_hours = input.work_hours ?? null;
    existing.task_id = input.task_id;
  } else {
    overtimeRows.push({
      id: crypto.randomUUID(),
      org_id: scenario.org_id,
      project_id: input.project_id,
      scenario_id: input.scenario_id,
      task_id: input.task_id,
      assignment_id: input.assignment_id,
      overtime_hours: hours,
      work_hours: input.work_hours ?? null,
    });
  }
  scenario.updated_at = nowIso();
  kick();
  return listScenarioOvertime(input.scenario_id);
}

export function overlayForScenario(scenarioId: string): ScenarioOverlay[] {
  const list = listScenarioDates(scenarioId);
  const drafts = list.length ? segmentsByTask(null, scenarioId) : new Map<string, TaskSegment[]>();
  const otByTask = new Map<string, ScheduleScenarioOvertime[]>();
  for (const r of listScenarioOvertime(scenarioId)) {
    const rows = otByTask.get(r.task_id) ?? [];
    rows.push(r);
    otByTask.set(r.task_id, rows);
  }
  const calFor = new Map<string, ReturnType<typeof memoTaskWorkCalendar>>();
  return list.map((d) => {
    const task = getTask(d.task_id);
    const storedStart = toIsoDate(task?.start_date);
    const storedFinish = toIsoDate(task?.end_date);
    const start = toIsoDate(d.start_date)!;
    const finish = toIsoDate(d.end_date);
    const row: ScenarioOverlay = {
      task_id: d.task_id,
      start,
      finish,
      storedStart,
      storedFinish,
      wouldMove: storedStart !== start || storedFinish !== finish,
    };
    if (d.times_set) {
      row.timesSet = true;
      row.startTime = normalizeTime(d.start_time);
      row.finishTime = normalizeTime(d.end_time);
      if (row.startTime !== normalizeTime(task?.start_time) || row.finishTime !== normalizeTime(task?.end_time)) {
        row.wouldMove = true;
      }
    }
    const draft = drafts.get(d.task_id);
    const stored = task ? listTaskSegments(task.id) : [];
    if (draft) {
      row.segments = draft;
      row.draftSegments = true;
      if (!sameSegments(draft, stored)) row.wouldMove = true;
    } else if (stored.length && task) {
      let memo = calFor.get(task.project_id);
      if (!memo) calFor.set(task.project_id, (memo = memoTaskWorkCalendar(task.project_id)));
      const fit = fitSegmentsToDates(
        stored,
        { start: storedStart, finish: storedFinish },
        { start, finish },
        segmentDayTest(memo(task.calendar_id))
      );
      if (fit?.segments.length) row.segments = fit.segments;
    }
    const ot = otByTask.get(d.task_id);
    if (ot?.length) {
      row.overtime = ot.flatMap((r) => {
        const a = getAssignment(r.assignment_id);
        if (!a) return [];
        const before = a.overtime_hours ?? 0;
        if (Math.abs(before - r.overtime_hours) > 1e-9) row.wouldMove = true;
        return [
          {
            assignment_id: r.assignment_id,
            resource_id: a.resource_id,
            before,
            after: r.overtime_hours,
            work_hours: a.work_hours == null ? (r.work_hours ?? null) : null,
          },
        ];
      });
    }
    return row;
  });
}

export function discardScenario(scenarioId: string) {
  const si = scenarios.findIndex((s) => s.id === scenarioId);
  if (si < 0) return false;
  for (let i = dates.length - 1; i >= 0; i--) {
    if (dates[i]!.scenario_id === scenarioId) dates.splice(i, 1);
  }
  for (let i = overtimeRows.length - 1; i >= 0; i--) {
    if (overtimeRows[i]!.scenario_id === scenarioId) overtimeRows.splice(i, 1);
  }
  clearScenarioSegments(scenarioId);
  scenarios.splice(si, 1);
  kick();
  return true;
}

export function scenarioView(scenarioId: string) {
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? null;
  if (!scenario) return null;
  return {
    scenario,
    overlay: overlayForScenario(scenarioId),
  };
}
