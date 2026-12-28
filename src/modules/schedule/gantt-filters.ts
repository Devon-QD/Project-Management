/**
 * Summary-strip numbers and the quick filters they drive.
 * Pure (no React) so the counts and the filtered Gantt always agree.
 */
import { dayIso, weightedPctComplete } from "@/lib/schedule/progress";
import { barTone, isoToDay, type GanttRow } from "@/modules/schedule/gantt-model";
import { isBehindPlan } from "@/modules/tasks/overdue";
import type { Task } from "@/modules/tasks/store";

export type QuickFilter =
  | "overdue"
  | "active"
  | "at_risk"
  | "blocked"
  | "critical"
  | "mine"
  | "next2w"
  | "missed_deadline"
  | `res:${string}`;

export const AT_RISK_WINDOW_DAYS = 14;
/** Progress may trail the straight-line plan by this many points before it counts. */
export const AT_RISK_SLACK_POINTS = 15;

/** Every quick filter except `res:` that the toolbar offers as a chip. */
export const FILTER_CHIPS: { key: QuickFilter; label: string }[] = [
  { key: "mine", label: "My tasks" },
  { key: "critical", label: "Critical" },
  { key: "overdue", label: "Overdue" },
  { key: "at_risk", label: "At risk" },
  { key: "next2w", label: "Next 2 weeks" },
  { key: "missed_deadline", label: "Missed deadline" },
];

export function filterLabel(f: QuickFilter, resourceName?: string): string {
  if (f.startsWith("res:")) return resourceName ? `Resource: ${resourceName}` : "Resource";
  const chip = FILTER_CHIPS.find((c) => c.key === f);
  if (chip) return chip.label;
  return f === "active" ? "In progress" : f === "blocked" ? "Blocked" : f;
}

const open = (r: GanttRow) =>
  r.task.status !== "done" &&
  r.task.status !== "cancelled" &&
  r.task.status !== "na" &&
  r.progress < 100;

/** Behind plan (1.51), as Overview and the task lists count overdue tasks. */
export function isOverdueRow(r: GanttRow, today: number) {
  return !r.task.inactive && isBehindPlan(r.task, dayIso(today));
}

/** Its current finish has passed: drawn red, whatever its planned finish. */
const isPastFinishRow = (r: GanttRow, today: number) =>
  barTone(r.task.status, r.span, r.progress, today, r.task.inactive) === "overdue";

/**
 * Flagged by hand, or not yet late but due within 14 days and further behind
 * a straight-line plan than {@link AT_RISK_SLACK_POINTS}.
 */
export function isAtRiskRow(r: GanttRow, today: number) {
  if (!open(r) || isOverdueRow(r, today) || isPastFinishRow(r, today)) return false;
  if (r.task.at_risk === true) return true;
  if (!r.span || r.span.start > today) return false;
  if (r.span.end - today > AT_RISK_WINDOW_DAYS) return false;
  const len = r.span.end - r.span.start + 1;
  const expected = Math.min(100, ((today - r.span.start + 1) / len) * 100);
  return expected - r.progress > AT_RISK_SLACK_POINTS;
}

/**
 * Planned (or did) finish after its deadline. Done tasks count too: a
 * deadline finished late stays missed. Cancelled and N/A tasks do not.
 */
export function isMissedDeadlineRow(
  r: GanttRow,
  deadlineOf?: (task: Task) => string | null
): boolean {
  if (!r.span || r.task.status === "cancelled" || r.task.status === "na") return false;
  const deadline = deadlineOf ? deadlineOf(r.task) : (r.task.deadline ?? null);
  if (!deadline) return false;
  return r.span.end > isoToDay(deadline);
}

export function rowMatches(
  f: QuickFilter,
  r: GanttRow,
  ctx: {
    today: number;
    critical: (id: string) => boolean;
    actorId?: string;
    resourceTaskIds?: ReadonlySet<string>;
    /** The task's deadline (its contract's when it has one); see `deadlineOf`. */
    deadline?: (task: Task) => string | null;
  }
): boolean {
  // Summaries only ever appear as context for a matching child.
  if (r.hasChildren) return false;
  switch (f) {
    case "overdue":
      return isOverdueRow(r, ctx.today);
    case "active":
      return r.task.status === "in_progress";
    case "at_risk":
      return isAtRiskRow(r, ctx.today);
    case "blocked":
      return r.task.status === "blocked";
    case "critical":
      return ctx.critical(r.task.id);
    case "mine":
      return Boolean(ctx.actorId) && (r.task.assignee_id === ctx.actorId || r.task.ball_in_court_id === ctx.actorId);
    case "next2w":
      return (
        open(r) &&
        !!r.span &&
        r.span.start <= ctx.today + AT_RISK_WINDOW_DAYS &&
        r.span.end >= ctx.today
      );
    case "missed_deadline":
      return isMissedDeadlineRow(r, ctx.deadline);
    default:
      return ctx.resourceTaskIds?.has(r.task.id) ?? false;
  }
}

/** Matching tasks plus every ancestor, in the original order, so the tree still builds. */
export function keepWithAncestors(tasks: Task[], matchIds: ReadonlySet<string>): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const keep = new Set<string>();
  for (const id of matchIds) {
    let cur = byId.get(id);
    while (cur && !keep.has(cur.id)) {
      keep.add(cur.id);
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
  }
  return tasks.filter((t) => keep.has(t.id));
}

export type ScheduleStats = {
  total: number;
  progress: number;
  active: number;
  overdue: number;
  atRisk: number;
  blocked: number;
  milestones: number;
  critical: number;
  start: number | null;
  end: number | null;
};

/** Counts are of real (leaf) tasks only — a late task is not also counted via its parents. */
export function scheduleStats(
  allRows: GanttRow[],
  critical: (id: string) => boolean,
  today: number
): ScheduleStats {
  const live = allRows.filter((r) => r.task.status !== "cancelled");
  const leaves = live.filter((r) => !r.hasChildren);
  let start: number | null = null;
  let end: number | null = null;
  for (const r of live) {
    if (!r.span) continue;
    start = start === null ? r.span.start : Math.min(start, r.span.start);
    end = end === null ? r.span.end : Math.max(end, r.span.end);
  }
  return {
    total: leaves.length,
    // The one definition of % complete, so every page shows the same figure.
    progress: weightedPctComplete(live.map((r) => r.task)),
    active: leaves.filter((r) => r.task.status === "in_progress").length,
    overdue: leaves.filter((r) => isOverdueRow(r, today)).length,
    atRisk: leaves.filter((r) => isAtRiskRow(r, today)).length,
    blocked: leaves.filter((r) => r.task.status === "blocked").length,
    milestones: live.filter((r) => r.milestone).length,
    critical: leaves.filter((r) => critical(r.task.id)).length,
    start,
    end,
  };
}

/** "10 months left", "3 weeks left", "Finished 2 days ago". */
export function timeLeftLabel(end: number, today: number): string {
  const d = end - today;
  if (d < 0) return `Ended ${-d} day${d === -1 ? "" : "s"} ago`;
  if (d === 0) return "Ends today";
  if (d < 14) return `${d} day${d === 1 ? "" : "s"} left`;
  if (d < 70) return `${Math.round(d / 7)} weeks left`;
  const m = Math.round(d / 30.44);
  return `${m} month${m === 1 ? "" : "s"} left`;
}
