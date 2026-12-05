/**
 * Report pieces for features added since 1.5 that the report did not show
 * yet: task deadlines (1.15), why a task is at risk (1.11 status pulses),
 * planned against actual hours by day (1.16), schedule cost per cost code
 * (1.7) and action items in meeting notes (1.14).
 *
 * Each reads the same helpers the app's own screens use, so the report says
 * what the Gantt, the usage grid, the Budget page and the notes pane say.
 */
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { deadlineOf, deadlineStatus } from "@/lib/schedule/deadline";
import { countWorkingDays } from "@/lib/working-days";
import type { LedgerLine } from "@/modules/budget/ledger";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { listActionLines, TASK_MARKER_RE } from "@/modules/notes/action-items";
import { listMeetingNotes } from "@/modules/notes/store";
import type {
  DeadlineSnap,
  HoursInPeriodSnap,
  ProjectReportData,
  TaskSnap,
} from "@/modules/reports/types";
import { dayToIso, type GanttRow } from "@/modules/schedule/gantt-model";
import { taskWorkCalendar } from "@/modules/schedule/import/store";
import { usageDataFor } from "@/modules/schedule/usage-data";
import { computeUsage } from "@/modules/schedule/usage-model";
import { currentPulse, latestPulse, PULSE_LABEL } from "@/modules/tasks/activity";
import {
  getTask,
  listProjectStatusUpdates,
  type Task,
  type TaskStatusUpdate,
} from "@/modules/tasks/store";

const CLOSED = new Set(["done", "na", "cancelled"]);
const LOOKAHEAD_DAYS = 21;
const DEADLINE_ROWS_MAX = 60;
const NOTE_ACTIONS_MAX = 60;

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------- deadlines

const STATE_RANK: Record<DeadlineSnap["state"], number> = {
  late: 0,
  missed: 1,
  on: 2,
  early: 3,
  met: 4,
};

/**
 * Deadlines worth a line in this report: every open task that finishes
 * after its deadline, open tasks whose deadline falls in the next three
 * weeks, and tasks finished in the period against their deadline (met or
 * missed). Finish dates come from the Gantt rows, so summaries roll up the
 * same way the Gantt draws them.
 */
export function deadlineSnaps(input: {
  rows: GanttRow[];
  contractDeadlines: Readonly<Record<string, string>>;
  critical: ReadonlySet<string>;
  period: { from: string; to: string };
  asOf: string;
}): DeadlineSnap[] {
  const { period, asOf } = input;
  const horizon = addDays(asOf, LOOKAHEAD_DAYS);
  const out: DeadlineSnap[] = [];
  for (const r of input.rows) {
    const t = r.task;
    if (t.status === "cancelled" || t.status === "na") continue;
    const resolved = deadlineOf(t, input.contractDeadlines);
    if (!resolved || !r.span) continue;
    const done = t.status === "done";
    const finish = done
      ? (t.actual_finish?.slice(0, 10) ?? dayToIso(r.span.end))
      : dayToIso(r.span.end);
    const calendar = taskWorkCalendar(t.project_id, t.calendar_id);
    const status = deadlineStatus({
      deadline: resolved.date,
      finish,
      actualFinish: t.actual_finish,
      done,
      calendar,
    });
    if (!status) continue;
    let { state, days, text } = status;
    // Still open after its deadline has passed: late, whatever the plan says.
    if (!done && (state === "early" || state === "on") && resolved.date < asOf) {
      state = "late";
      days = Math.max(1, countWorkingDays(addDays(resolved.date, 1), asOf, calendar));
      text = `Not finished; deadline passed ${days} working day${days === 1 ? "" : "s"} ago`;
    }
    const keep =
      state === "late" ||
      (done && finish >= period.from && finish <= period.to) ||
      (done && resolved.date >= period.from && resolved.date <= period.to) ||
      (!done && resolved.date <= horizon);
    if (!keep) continue;
    out.push({
      title: t.title,
      wbs: r.wbs ?? t.wbs_code ?? null,
      deadline: resolved.date,
      source: resolved.source,
      finish,
      state,
      days,
      text,
      critical: input.critical.has(t.id),
    });
  }
  return out
    .sort(
      (a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] ||
        a.deadline.localeCompare(b.deadline) ||
        a.title.localeCompare(b.title)
    )
    .slice(0, DEADLINE_ROWS_MAX);
}

// ------------------------------------------------------------ at-risk why

/** Latest pulse per task on a project. */
export function latestPulses(projectId: string): Map<string, TaskStatusUpdate> {
  const byTask = new Map<string, TaskStatusUpdate[]>();
  for (const u of listProjectStatusUpdates(projectId)) {
    const list = byTask.get(u.task_id) ?? [];
    list.push(u);
    byTask.set(u.task_id, list);
  }
  const out = new Map<string, TaskStatusUpdate>();
  for (const [id, list] of byTask) {
    const latest = latestPulse(list);
    if (latest) out.set(id, latest);
  }
  return out;
}

/**
 * Why a flagged task is at risk, as the task panel's pill shows it: the
 * latest status pulse with its note when it agrees with the flag, else a
 * late delivery (the only other thing that sets the flag).
 */
export function riskOf(
  task: Pick<Task, "at_risk">,
  latest: TaskStatusUpdate | null
): TaskSnap["risk"] {
  if (task.at_risk !== true) return null;
  const view = currentPulse(task, latest);
  if (view?.source === "pulse" && view.update) {
    return {
      label: PULSE_LABEL[view.pulse],
      note: mentionsToPlain(view.update.summary).trim() || null,
      by: view.update.author_name || null,
      on: view.update.created_at.slice(0, 10),
    };
  }
  return { label: "Late delivery", note: null, by: null, on: null };
}

// ------------------------------------------------------- hours by day

/**
 * Planned hours (the usage grid's spread, contours and typed hours
 * included) and approved timesheet hours for the report period, per work
 * resource. Null when nobody has hours in the period.
 */
export function hoursInPeriod(input: {
  projectId: string;
  tasks: Task[];
  period: { from: string; to: string };
  asOf: string;
}): HoursInPeriodSnap | null {
  const { from, to } = input.period;
  const data = usageDataFor(input.projectId, { statusDate: input.asOf });
  if (!data.assignments.length && !data.actuals.length) return null;
  const calc = computeUsage({ tasks: input.tasks, data });
  const names = new Map(data.resources.map((r) => [r.id, r.name]));
  const inRange = (d: string) => d >= from && d <= to;

  type Row = HoursInPeriodSnap["rows"][number];
  const byResource = new Map<string, Row>();
  const rowFor = (resourceId: string): Row => {
    let row = byResource.get(resourceId);
    if (!row) {
      row = {
        resourceName: names.get(resourceId) ?? "Resource",
        plannedHours: 0,
        actualHours: 0,
        plannedCost: 0,
        overDays: 0,
      };
      byResource.set(resourceId, row);
    }
    return row;
  };

  let matchedActual = 0;
  for (const a of calc.byAssignment.values()) {
    let planned = 0;
    for (const d of a.spread.days) if (inRange(d.date)) planned += d.hours + d.overtime;
    let cost = 0;
    for (const [date, c] of a.costByDay) if (inRange(date)) cost += c;
    let actual = 0;
    for (const [date, h] of calc.actualByAssignment.get(a.id) ?? []) {
      if (inRange(date)) actual += h;
    }
    if (planned <= 0 && actual <= 0) continue;
    const row = rowFor(a.resourceId);
    row.plannedHours += planned;
    row.plannedCost += cost;
    row.actualHours += actual;
    matchedActual += actual;
  }
  for (const key of calc.over) {
    const [resourceId, date] = key.split("|") as [string, string];
    if (inRange(date) && byResource.has(resourceId)) rowFor(resourceId).overDays += 1;
  }

  let allActual = 0;
  for (const days of calc.actualByTask.values()) {
    for (const [date, h] of days) if (inRange(date)) allActual += h;
  }
  const rows = [...byResource.values()]
    .map((r) => ({
      ...r,
      plannedHours: round1(r.plannedHours),
      actualHours: round1(r.actualHours),
      plannedCost: round2(r.plannedCost),
    }))
    .sort((a, b) => b.plannedHours - a.plannedHours || a.resourceName.localeCompare(b.resourceName));
  const unmatched = round1(Math.max(0, allActual - matchedActual));
  if (!rows.length && unmatched <= 0) return null;
  return {
    from,
    to,
    statusDate: input.asOf,
    rows,
    plannedHours: round1(rows.reduce((s, r) => s + r.plannedHours, 0)),
    actualHours: round1(rows.reduce((s, r) => s + r.actualHours, 0)),
    unmatchedActualHours: unmatched,
    plannedCost: round2(rows.reduce((s, r) => s + r.plannedCost, 0)),
  };
}

// --------------------------------------------------------- schedule cost

/** What the schedule's resources cost per cost code, as the Budget page shows it. */
export function scheduleCostSnap(
  projectId: string,
  tasks: Task[],
  lines: LedgerLine[]
): ProjectReportData["cost"]["scheduleCost"] {
  const cost = projectScheduleCost(projectId, { tasks });
  if (!(cost.total > 0)) return null;
  const onLines = new Set(lines.map((l) => l.cost_code_id));
  let noBudgetLine = 0;
  const byCostCodeId: Record<string, number> = {};
  for (const [codeId, amount] of Object.entries(cost.byCostCode)) {
    if (!(amount > 0)) continue;
    byCostCodeId[codeId] = round2(amount);
    if (!onLines.has(codeId)) noBudgetLine += amount;
  }
  return {
    total: round2(cost.total),
    byCostCodeId,
    noBudgetLine: round2(noBudgetLine),
    uncoded: round2(cost.uncoded),
  };
}

// --------------------------------------------------- meeting note actions

function plainActionText(content: string) {
  return mentionsToPlain(content.replace(new RegExp(TASK_MARKER_RE.source, "gi"), ""))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Checklist lines (`- [ ] …`) in meeting notes: every open one, and the
 * ones from meetings held in the period. A line converted to a task is open
 * until that task is finished.
 */
export function noteActionItems(
  projectId: string,
  period: { from: string; to: string }
): ProjectReportData["actionItems"] {
  const out: ProjectReportData["actionItems"] = [];
  for (const note of listMeetingNotes(projectId)) {
    const inPeriod = note.meeting_date >= period.from && note.meeting_date <= period.to;
    for (const line of listActionLines(note.body)) {
      const item = plainActionText(line.content);
      if (!item) continue;
      const task = line.taskIds
        .map((id) => getTask(id))
        .find((t): t is Task => Boolean(t && t.project_id === projectId));
      const open = task ? !CLOSED.has(task.status) : !line.checked;
      if (!open && !inPeriod) continue;
      out.push({
        meeting: note.title || "Meeting notes",
        date: note.meeting_date,
        item,
        task: task?.title ?? null,
        taskStatus: task?.status ?? null,
        open,
        source: "note",
      });
      if (out.length >= NOTE_ACTIONS_MAX) return out;
    }
  }
  return out;
}
