import { persistentArray, touch } from "@/lib/persistence/state";
import {
  inferRecurrencePattern,
  patternFromMspRecurringData,
  patternFromRow,
  rowFromPattern,
  type MspRecurringData,
  type RecurrenceCalendar,
  type RecurrencePattern,
  type RecurrenceRow,
} from "@/lib/schedule/recurrence";
import { toWorkCalendar } from "@/lib/working-days";
import { listCalendars } from "@/modules/schedule/import/store";
import { getTask, listTasks, updateTask } from "@/modules/tasks/store";
import { projectCalendarOf } from "@/lib/schedule/elapsed";

/**
 * A recurring task's pattern (`task_recurrences`, release E). The series is
 * a summary task whose subtasks are its occurrences: normal tasks carrying
 * `recurrence_id` and `occurrence_index`. `version` goes up on every change
 * so two people editing the pattern cannot overwrite each other.
 */
export type TaskRecurrence = RecurrenceRow & {
  id: string;
  org_id: string;
  project_id: string;
  summary_task_id: string;
  /** Default resources each new occurrence gets at 100%. */
  resource_ids: string[];
  version: number;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
};

function rows() {
  return persistentArray<TaskRecurrence>("task_recurrences", () => []);
}

/** Rows loaded from SQL may miss the array field or carry nulls. */
function normalise(r: TaskRecurrence): TaskRecurrence {
  if (!Array.isArray(r.resource_ids)) r.resource_ids = [];
  if (!Number.isFinite(r.version) || r.version < 1) r.version = 1;
  return r;
}

export function getRecurrence(id: string): TaskRecurrence | null {
  const r = rows().find((x) => x.id === id);
  return r ? normalise(r) : null;
}

export function listProjectRecurrences(projectId: string): TaskRecurrence[] {
  return rows()
    .filter((r) => r.project_id === projectId)
    .map(normalise);
}

export function recurrencePattern(r: TaskRecurrence): RecurrencePattern {
  return patternFromRow(r);
}

export function createRecurrence(input: {
  /** Chosen up front so the summary task can point at the series. */
  id?: string;
  org_id: string;
  project_id: string;
  summary_task_id: string;
  pattern: RecurrencePattern;
  resource_ids?: string[];
  actor: { id: string; name: string };
  /** Restores keep the original times. */
  created_at?: string;
}): TaskRecurrence {
  const now = new Date().toISOString();
  const row: TaskRecurrence = {
    id: input.id ?? crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    summary_task_id: input.summary_task_id,
    ...rowFromPattern(input.pattern),
    resource_ids: [...new Set(input.resource_ids ?? [])],
    version: 1,
    created_by: input.actor.id,
    created_by_name: input.actor.name,
    created_at: input.created_at ?? now,
    updated_by: input.actor.id,
    updated_by_name: input.actor.name,
    updated_at: input.created_at ?? now,
  };
  rows().push(row);
  touch("task_recurrences");
  return row;
}

/** Replace the pattern (and default resources); bumps `version`. */
export function updateRecurrence(
  id: string,
  input: {
    pattern: RecurrencePattern;
    resource_ids?: string[];
    actor: { id: string; name: string };
  }
): TaskRecurrence | null {
  const row = getRecurrence(id);
  if (!row) return null;
  Object.assign(row, rowFromPattern(input.pattern));
  if (input.resource_ids) row.resource_ids = [...new Set(input.resource_ids)];
  row.version += 1;
  row.updated_by = input.actor.id;
  row.updated_by_name = input.actor.name;
  row.updated_at = new Date().toISOString();
  touch("task_recurrences");
  return row;
}

/** Point a series at its (restored) summary task. */
export function setRecurrenceSummary(id: string, summaryTaskId: string) {
  const row = getRecurrence(id);
  if (!row) return null;
  row.summary_task_id = summaryTaskId;
  touch("task_recurrences");
  return row;
}

/** Drop series rows (their tasks are handled by the caller). */
export function removeRecurrences(ids: Iterable<string>) {
  const set = new Set(ids);
  if (!set.size) return;
  const list = rows();
  for (let i = list.length - 1; i >= 0; i--) {
    if (set.has(list[i]!.id)) list.splice(i, 1);
  }
  touch("task_recurrences");
}

/** Series whose summary task is gone or no longer points at them (an undone import). */
export function pruneOrphanRecurrences(projectId: string) {
  const gone = listProjectRecurrences(projectId)
    .filter((r) => {
      const summary = getTask(r.summary_task_id);
      return !summary || summary.deleted_at != null || summary.recurrence_id !== r.id;
    })
    .map((r) => r.id);
  removeRecurrences(gone);
  return gone;
}

/**
 * The project calendar a series follows (the calendar marked as the
 * project's, else the first), with exception names kept so moves can say
 * "Moved to Tue: Corpus Christi". Null: the built-in T&T calendar.
 */
export function recurrenceCalendarFor(projectId: string): { calendar: RecurrenceCalendar; name: string | null } {
  const list = listCalendars(projectId);
  const row = projectCalendarOf(list);
  if (!row) return { calendar: null, name: null };
  return {
    calendar: { weekdays: toWorkCalendar(row).weekdays, exceptions: row.exceptions },
    name: row.name,
  };
}

/**
 * An imported recurring task (Microsoft Project `<Recurring>` summary): make
 * its series over the subtasks it already has, keeping the file's dates.
 * The pattern comes from `<RecurringData>` when the file has one, else from
 * the occurrence dates. Null with a reason when no pattern fits.
 */
export function linkImportedSeries(input: {
  org_id: string;
  project_id: string;
  summaryTaskId: string;
  recurringData?: MspRecurringData | null;
  actor: { id: string; name: string };
}): { ok: true; recurrence: TaskRecurrence } | { ok: false; reason: string } {
  const summary = getTask(input.summaryTaskId);
  if (!summary) return { ok: false, reason: "its summary task is missing" };
  if (summary.recurrence_id && getRecurrence(summary.recurrence_id)) {
    return { ok: true, recurrence: getRecurrence(summary.recurrence_id)! };
  }
  const children = listTasks(input.project_id)
    .filter((t) => t.parent_id === summary.id && t.start_date)
    .sort((a, b) => (a.start_date! < b.start_date! ? -1 : a.start_date! > b.start_date! ? 1 : 0));
  if (!children.length) return { ok: false, reason: "it has no dated occurrences" };
  const { calendar } = recurrenceCalendarFor(input.project_id);
  const occurrences = children.map((c) => ({ start: c.start_date!, finish: c.end_date ?? c.start_date! }));
  const inferred = inferRecurrencePattern(occurrences, calendar);
  const fromFile = input.recurringData
    ? patternFromMspRecurringData(input.recurringData, {
        start: children[0]!.start_date!,
        durationDays: inferred?.durationDays ?? 1,
        count: children.length,
      })
    : null;
  const pattern = fromFile ?? inferred;
  if (!pattern) return { ok: false, reason: "its dates do not follow a daily, weekly or monthly pattern" };
  const recurrence = createRecurrence({
    org_id: input.org_id,
    project_id: input.project_id,
    summary_task_id: summary.id,
    pattern,
    actor: input.actor,
  });
  updateTask(summary.id, { recurrence_id: recurrence.id, occurrence_index: null });
  children.forEach((c, i) => updateTask(c.id, { recurrence_id: recurrence.id, occurrence_index: i + 1 }));
  return { ok: true, recurrence };
}
