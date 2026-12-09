/**
 * Task change notices (1.54.0): what changed on a task, worded for the
 * people on the project who did not make the change. Pure functions only,
 * so the server side (task-change-notify.ts) and unit tests share them.
 *
 * Every write path takes a snapshot of the tasks it may touch, makes its
 * change, and diffs the snapshot against the tasks afterwards. That way the
 * task panel, the Gantt table, the status pulse and imports all say the same
 * thing, and nobody has to remember to call a notifier in each action.
 */
import type { TaskStatus } from "@/modules/tasks/store";

export type TaskSnap = {
  id: string;
  title: string;
  project_id: string;
  progress: number;
  status: TaskStatus;
  at_risk: boolean;
  start_date: string | null;
  end_date: string | null;
  deleted: boolean;
};

export type FlagLevel = "at_risk" | "blocked";

export type TaskChange =
  | { kind: "flagged"; level: FlagLevel; note?: string | null }
  | { kind: "back_on_track"; note?: string | null }
  | { kind: "completed" }
  | { kind: "status"; from: TaskStatus; to: TaskStatus }
  | { kind: "progress"; from: number; to: number }
  | {
      kind: "dates";
      start_from: string | null;
      start_to: string | null;
      end_from: string | null;
      end_to: string | null;
    };

export type TaskChangeKind = TaskChange["kind"];

/** Notification event per change kind; the first change of a task decides. */
export const TASK_CHANGE_EVENT: Record<TaskChangeKind, string> = {
  flagged: "task.flagged",
  back_on_track: "task.back_on_track",
  completed: "task.completed",
  status: "task.progress",
  progress: "task.progress",
  dates: "task.dates_moved",
};

/** Many tasks changed at once (Gantt table paste, import): one notice each. */
export const TASK_CHANGES_SUMMARY_EVENT = "task.changes_summary";

/** All task-change events, for preferences and the since-last-visit card. */
export const TASK_CHANGE_EVENTS = [
  "task.flagged",
  "task.back_on_track",
  "task.completed",
  "task.progress",
  "task.dates_moved",
  TASK_CHANGES_SUMMARY_EVENT,
] as const;

export function isTaskChangeEvent(key: string): boolean {
  return (TASK_CHANGE_EVENTS as readonly string[]).includes(key);
}

/** More changed tasks than this in one save become one summary notice. */
export const SUMMARY_OVER = 5;

/** Repeat progress or date edits by the same person fold into one notice. */
export const GROUP_WINDOW_MS = 30 * 60_000;

const KIND_ORDER: TaskChangeKind[] = [
  "flagged",
  "back_on_track",
  "completed",
  "status",
  "progress",
  "dates",
];

const STATUS_WORD: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
  cancelled: "Cancelled",
  na: "N/A",
};

const FINISHED = new Set<TaskStatus>(["done", "cancelled", "na"]);

const day = (d: string | null) => (d ? d.slice(0, 10) : null);

export function snapTask(t: {
  id: string;
  title: string;
  project_id: string;
  progress?: number | null;
  status: TaskStatus;
  at_risk?: boolean | null;
  start_date?: string | null;
  end_date?: string | null;
  deleted_at?: string | null;
}): TaskSnap {
  return {
    id: t.id,
    title: t.title,
    project_id: t.project_id,
    progress: Math.round(Number(t.progress ?? 0)),
    status: t.status,
    at_risk: t.at_risk === true,
    start_date: day(t.start_date ?? null),
    end_date: day(t.end_date ?? null),
    deleted: Boolean(t.deleted_at),
  };
}

function flagLevel(s: TaskSnap): FlagLevel | null {
  if (s.status === "blocked") return "blocked";
  return s.at_risk ? "at_risk" : null;
}

/** What a person on the team would want to know, most important first. */
export function diffTask(before: TaskSnap, after: TaskSnap): TaskChange[] {
  if (before.deleted || after.deleted) return [];
  const out: TaskChange[] = [];
  const wasFlag = flagLevel(before);
  const nowFlag = flagLevel(after);
  const completed = !FINISHED.has(before.status) && after.status === "done";
  if (nowFlag && nowFlag !== wasFlag && !FINISHED.has(after.status)) {
    out.push({ kind: "flagged", level: nowFlag });
  } else if (wasFlag && !nowFlag && !completed) {
    out.push({ kind: "back_on_track" });
  }
  if (completed) {
    out.push({ kind: "completed" });
  } else if (
    // Into or out of Blocked is the flag's news, told above.
    before.status !== after.status &&
    after.status !== "blocked" &&
    before.status !== "blocked"
  ) {
    out.push({ kind: "status", from: before.status, to: after.status });
  }
  if (before.progress !== after.progress && !(completed && after.progress >= 100)) {
    out.push({ kind: "progress", from: before.progress, to: after.progress });
  }
  if (before.start_date !== after.start_date || before.end_date !== after.end_date) {
    out.push({
      kind: "dates",
      start_from: before.start_date,
      start_to: after.start_date,
      end_from: before.end_date,
      end_to: after.end_date,
    });
  }
  return out.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/** Changed tasks between two snapshots (tasks only in `after` are new: skipped). */
export function diffSnapshots(
  before: Map<string, TaskSnap>,
  after: Map<string, TaskSnap>
): { task: TaskSnap; changes: TaskChange[] }[] {
  const out: { task: TaskSnap; changes: TaskChange[] }[] = [];
  for (const [id, b] of before) {
    const a = after.get(id);
    if (!a) continue;
    const changes = diffTask(b, a);
    if (changes.length) out.push({ task: a, changes });
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Dec" (adds the year when it differs from `thisYear`). */
export function shortDate(iso: string | null, thisYear?: string): string {
  if (!iso) return "none";
  const [y, m, d] = iso.split("-");
  const label = `${Number(d)} ${MONTHS[Number(m) - 1] ?? m}`;
  return thisYear && y !== thisYear ? `${label} ${y}` : label;
}

function dayDiff(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** One line per change, for the notice body and the digest. */
export function describeChange(c: TaskChange, thisYear?: string): string {
  switch (c.kind) {
    case "flagged":
      return `${c.level === "blocked" ? "Blocked" : "At risk"}${c.note ? `: ${c.note}` : ""}`;
    case "back_on_track":
      return `Back on track${c.note ? `: ${c.note}` : ""}`;
    case "completed":
      return "Completed";
    case "status":
      return `Status ${STATUS_WORD[c.from]} → ${STATUS_WORD[c.to]}`;
    case "progress":
      return `Progress ${c.from}% → ${c.to}%`;
    case "dates": {
      const parts: string[] = [];
      if (c.start_from !== c.start_to) {
        parts.push(`Start ${shortDate(c.start_from, thisYear)} → ${shortDate(c.start_to, thisYear)}`);
      }
      if (c.end_from !== c.end_to) {
        const d = dayDiff(c.end_from, c.end_to);
        const shift = d ? ` (${d > 0 ? "+" : ""}${d}d)` : "";
        parts.push(`Finish ${shortDate(c.end_from, thisYear)} → ${shortDate(c.end_to, thisYear)}${shift}`);
      }
      return parts.join(" · ");
    }
  }
}

/** Notice title: "Ana flagged Pour slab L3 At risk". */
export function changeTitle(actorName: string, taskTitle: string, first: TaskChange): string {
  switch (first.kind) {
    case "flagged":
      return `${actorName} flagged ${taskTitle} ${first.level === "blocked" ? "Blocked" : "At risk"}`;
    case "back_on_track":
      return `${actorName} put ${taskTitle} back on track`;
    case "completed":
      return `${actorName} completed ${taskTitle}`;
    case "status":
    case "progress":
      return `${actorName} updated progress on ${taskTitle}`;
    case "dates":
      return `${actorName} moved ${taskTitle}`;
  }
}

export function changeBody(changes: TaskChange[], thisYear?: string): string {
  return changes.map((c) => describeChange(c, thisYear)).filter(Boolean).join(" · ");
}

/**
 * A newer edit by the same person on the same task, folded into the notice
 * they have not read yet: progress keeps its first "from", dates their first
 * "from". Returns null when the result says nothing (put back as it was).
 */
export function mergeChanges(older: TaskChange[], newer: TaskChange[]): TaskChange[] | null {
  const out: TaskChange[] = [];
  const byKind = new Map(older.map((c) => [c.kind, c] as const));
  const seen = new Set<TaskChangeKind>();
  for (const n of newer) {
    seen.add(n.kind);
    const o = byKind.get(n.kind);
    if (n.kind === "progress" && o?.kind === "progress") {
      if (o.from !== n.to) out.push({ kind: "progress", from: o.from, to: n.to });
    } else if (n.kind === "status" && o?.kind === "status") {
      if (o.from !== n.to) out.push({ kind: "status", from: o.from, to: n.to });
    } else if (n.kind === "dates" && o?.kind === "dates") {
      const merged = {
        kind: "dates" as const,
        start_from: o.start_from,
        start_to: n.start_to,
        end_from: o.end_from,
        end_to: n.end_to,
      };
      if (merged.start_from !== merged.start_to || merged.end_from !== merged.end_to) out.push(merged);
    } else {
      out.push(n);
    }
  }
  for (const o of older) if (!seen.has(o.kind)) out.push(o);
  out.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return out.length ? out : null;
}

/** Only quiet changes (progress, status, dates) fold together. */
export function isGroupable(changes: TaskChange[]): boolean {
  return changes.every((c) => c.kind === "progress" || c.kind === "status" || c.kind === "dates");
}

export type ChangeCounts = {
  tasks: number;
  flagged: number;
  back_on_track: number;
  completed: number;
  progress: number;
  dates: number;
};

export function countChanges(rows: { changes: TaskChange[] }[]): ChangeCounts {
  const c: ChangeCounts = { tasks: rows.length, flagged: 0, back_on_track: 0, completed: 0, progress: 0, dates: 0 };
  for (const r of rows) {
    const kinds = new Set(r.changes.map((x) => x.kind));
    if (kinds.has("flagged")) c.flagged += 1;
    if (kinds.has("back_on_track")) c.back_on_track += 1;
    if (kinds.has("completed")) c.completed += 1;
    if (kinds.has("progress") || kinds.has("status")) c.progress += 1;
    if (kinds.has("dates")) c.dates += 1;
  }
  return c;
}

export function summaryBody(c: ChangeCounts): string {
  const parts: string[] = [];
  if (c.flagged) parts.push(`${c.flagged} flagged`);
  if (c.back_on_track) parts.push(`${c.back_on_track} back on track`);
  if (c.completed) parts.push(`${c.completed} completed`);
  if (c.progress) parts.push(`${c.progress} progress`);
  if (c.dates) parts.push(`${c.dates} dates moved`);
  return parts.join(" · ");
}

export function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
