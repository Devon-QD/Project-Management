import { scheduleLeaves } from "@/lib/schedule/progress";
import { isBlocked } from "@/modules/tasks/dependencies";
import type { Task } from "@/modules/tasks/store";

/**
 * Due-date attention states, computed from the due date and today's date in
 * America/Port_of_Spain. Deliberately not "critical" — that means critical path.
 */
export type DueState = "none" | "due_soon" | "overdue" | "seriously_overdue";

export const DUE_SOON_DAYS = 3;
export const SERIOUSLY_OVERDUE_DAYS = 7;

export const DUE_STATE_LABEL: Record<DueState, string> = {
  none: "On time",
  due_soon: "Due soon",
  overdue: "Overdue",
  seriously_overdue: "Seriously overdue",
};

/** Sort weight: worst first. */
export const DUE_STATE_RANK: Record<DueState, number> = {
  seriously_overdue: 0,
  overdue: 1,
  due_soon: 2,
  none: 3,
};

/** `?due=` filter values on task lists. */
export const DUE_FILTERS = ["attention", "behind_plan", "overdue", "due_soon", "seriously_overdue"] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

const DAY_MS = 86_400_000;

function dayNum(iso: string) {
  if (!iso) return Number.NaN;
  const n = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(n) ? Math.floor(n / DAY_MS) : Number.NaN;
}

/** Matches the Gantt's notion of done: status done/cancelled/N/A or 100% progress. */
export function isComplete(task: Pick<Task, "status" | "progress">) {
  return (
    task.status === "done" ||
    task.status === "cancelled" ||
    task.status === "na" ||
    task.progress >= 100
  );
}

export type DueInfo = {
  state: DueState;
  /** Days past due (>0 when overdue). */
  daysLate: number;
  /** Days until due (>=0 when not yet due). */
  daysLeft: number | null;
  /** Manually marked overdue (reason in `task.overdue_flag_reason`). */
  flagged: boolean;
};

export function dueInfo(
  task: Pick<Task, "status" | "progress" | "end_date"> &
    Partial<Pick<Task, "overdue_flag_reason">>,
  todayIso: string
): DueInfo {
  const flagged = Boolean(task.overdue_flag_reason);
  if (isComplete(task)) {
    return { state: "none", daysLate: 0, daysLeft: null, flagged: false };
  }
  if (!task.end_date || !todayIso) {
    return flagged
      ? { state: "overdue", daysLate: 0, daysLeft: null, flagged }
      : { state: "none", daysLate: 0, daysLeft: null, flagged };
  }
  const endN = dayNum(task.end_date);
  const todayN = dayNum(todayIso);
  if (!Number.isFinite(endN) || !Number.isFinite(todayN)) {
    return flagged
      ? { state: "overdue", daysLate: 0, daysLeft: null, flagged }
      : { state: "none", daysLate: 0, daysLeft: null, flagged };
  }
  const diff = endN - todayN;
  if (diff < 0) {
    const late = -diff;
    return {
      state: late > SERIOUSLY_OVERDUE_DAYS ? "seriously_overdue" : "overdue",
      daysLate: late,
      daysLeft: null,
      flagged,
    };
  }
  if (flagged) return { state: "overdue", daysLate: 0, daysLeft: diff, flagged };
  return {
    state: diff <= DUE_SOON_DAYS ? "due_soon" : "none",
    daysLate: 0,
    daysLeft: diff,
    flagged,
  };
}

/**
 * The finish the task was planned to have (1.51): its baseline finish, which
 * is the imported or saved baseline, else the date it was first given.
 * Rescheduling never moves it, so lateness measured against it stays put
 * when work left moves to the status date (DCMA "missed tasks", P6 and
 * Project's finish variance).
 */
export function planFinish(task: Pick<Task, "end_date" | "baseline_due">): string | null {
  return task.baseline_due || task.end_date || null;
}

/** Not finished, and its planned finish is before today: behind plan. */
export function isBehindPlan(
  task: Pick<Task, "status" | "progress" | "end_date" | "baseline_due">,
  todayIso: string
): boolean {
  if (isComplete(task)) return false;
  const plan = dayNum(planFinish(task) ?? "");
  const today = dayNum(todayIso);
  return Number.isFinite(plan) && Number.isFinite(today) && plan < today;
}

export function matchesDueFilter(state: DueState, filter: DueFilter | null, behindPlan = false) {
  if (!filter) return true;
  if (filter === "behind_plan") return behindPlan;
  if (filter === "attention") return state !== "none";
  if (filter === "overdue") return state === "overdue" || state === "seriously_overdue";
  return state === filter;
}

export function parseDueFilter(v: string | null | undefined): DueFilter | null {
  return (DUE_FILTERS as readonly string[]).includes(v ?? "") ? (v as DueFilter) : null;
}

/** Current due minus baseline due, in days (+ = late vs baseline). */
export function varianceDays(
  task: Pick<Task, "end_date" | "baseline_due">
): number | null {
  if (!task.end_date || !task.baseline_due) return null;
  return dayNum(task.end_date) - dayNum(task.baseline_due);
}

export function formatVariance(days: number | null) {
  if (days === null) return "—";
  if (days === 0) return "0d";
  return days > 0 ? `+${days}d` : `${days}d`;
}

/** Who must act now: explicit ball-in-court holder, else the assignee. */
export function ballInCourt(
  task: Pick<Task, "ball_in_court_id" | "ball_in_court_name" | "assignee_id" | "assignee_name">
): { id: string | null; name: string | null; explicit: boolean } {
  if (task.ball_in_court_id) {
    return {
      id: task.ball_in_court_id,
      name: task.ball_in_court_name ?? null,
      explicit: true,
    };
  }
  return {
    id: task.assignee_id ?? null,
    name: task.assignee_name ?? null,
    explicit: false,
  };
}

export type DueCounts = Record<Exclude<DueState, "none">, number> & {
  /**
   * overdue + seriously overdue: the current finish has passed. After a
   * schedule update these move past the status date, so this counts tasks
   * whose dates need updating.
   */
  late: number;
  /** Planned (baseline) finish has passed and not done: the overdue figure (1.51). */
  behind_plan: number;
  /** Status blocked, as Schedule and the health rating count it. */
  blocked: number;
  /** Start reached, but predecessors still hold it. */
  waiting: number;
};

export function dueCounts(tasks: Task[], todayIso: string): DueCounts {
  const out = { due_soon: 0, overdue: 0, seriously_overdue: 0, late: 0, behind_plan: 0, blocked: 0, waiting: 0 };
  const leaves = new Set(scheduleLeaves(tasks).map((t) => t.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const t of tasks) {
    const leaf = leaves.has(t.id);
    if (leaf && t.status === "blocked") out.blocked += 1;
    else if (isBlocked(t, byId, todayIso)) out.waiting += 1;
    if (leaf && isBehindPlan(t, todayIso)) out.behind_plan += 1;
    const s = dueInfo(t, todayIso).state;
    if (s === "none") continue;
    out[s] += 1;
    if (s !== "due_soon") out.late += 1;
  }
  return out;
}
