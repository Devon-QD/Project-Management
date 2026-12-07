/**
 * Schedule checks (1.50.0): the 14-point check planners and project owners
 * run on every schedule update (the DCMA 14-point assessment), and the
 * comparison of an update with the schedule it replaced.
 *
 * Client-safe: types and labels only. The checks are in checks.ts, the
 * comparison in review.ts (both pure), and the snapshot of a project's
 * schedule in snapshot.ts (server).
 */

export type ScheduleCheckId =
  | "logic"
  | "leads"
  | "lags"
  | "rel_types"
  | "hard_constraints"
  | "high_float"
  | "negative_float"
  | "high_duration"
  | "invalid_dates"
  | "resources"
  | "missed_tasks"
  | "critical_path_test"
  | "cpli"
  | "bei";

export type ScheduleCheckMeta = {
  id: ScheduleCheckId;
  no: number;
  name: string;
  target: string;
  /** What it looks for and why it matters, in plain words. */
  explain: string;
};

/** Working days above which float or a duration counts as high (DCMA: 44). */
export const HIGH_DAYS = 44;

export const SCHEDULE_CHECKS: readonly ScheduleCheckMeta[] = [
  {
    id: "logic",
    no: 1,
    name: "Missing logic",
    target: "≤ 5%",
    explain:
      "Unfinished tasks need a predecessor and a successor, or their dates don't follow the work. The project's start and finish milestones may miss one side. Links on a summary task count for the tasks under it.",
  },
  {
    id: "leads",
    no: 2,
    name: "Leads",
    target: "None",
    explain: "Links with a negative lag (a lead) let work start before its predecessor allows and hide the real sequence.",
  },
  {
    id: "lags",
    no: 3,
    name: "Lags",
    target: "≤ 5%",
    explain: "Positive lags often stand in for work that should be its own task, such as curing or an approval.",
  },
  {
    id: "rel_types",
    no: 4,
    name: "Link types",
    target: "≥ 90% finish-to-start",
    explain: "Most links should be finish-to-start. Start-to-finish links are rarely right.",
  },
  {
    id: "hard_constraints",
    no: 5,
    name: "Hard constraints",
    target: "≤ 5%",
    explain:
      "Must start on, Must finish on, Start no later than and Finish no later than fix dates, so the logic can't move them.",
  },
  {
    id: "high_float",
    no: 6,
    name: "High float",
    target: "≤ 5%",
    explain: `More than ${HIGH_DAYS} working days of total float usually means a successor is missing.`,
  },
  {
    id: "negative_float",
    no: 7,
    name: "Negative float",
    target: "None",
    explain:
      "The task is planned to finish after a deadline or a constraint date: the programme can't meet it as it stands.",
  },
  {
    id: "high_duration",
    no: 8,
    name: "Long tasks",
    target: "≤ 5%",
    explain: `Unfinished tasks longer than ${HIGH_DAYS} working days are hard to track. Break them into shorter tasks.`,
  },
  {
    id: "invalid_dates",
    no: 9,
    name: "Invalid dates",
    target: "None",
    explain:
      "Work still planned before the status date (it should have started or finished by then), or actual dates after the status date.",
  },
  {
    id: "resources",
    no: 10,
    name: "Resources",
    target: "None",
    explain: "In a resource-loaded schedule, unfinished tasks with a duration should have resources.",
  },
  {
    id: "missed_tasks",
    no: 11,
    name: "Missed tasks",
    target: "≤ 5%",
    explain: "Tasks the baseline had finishing by the status date that finished late or haven't finished.",
  },
  {
    id: "critical_path_test",
    no: 12,
    name: "Critical path test",
    target: "Pass",
    explain:
      "A long delay on the first unfinished critical task should push the project finish back by about as much. If it doesn't, the critical path is broken (a missing link or a hard constraint).",
  },
  {
    id: "cpli",
    no: 13,
    name: "Critical path length index",
    target: "≥ 0.95",
    explain:
      "(Working days to the forecast finish + float to the baseline finish) ÷ working days to the forecast finish. Below 0.95 the baseline finish is unlikely to be met.",
  },
  {
    id: "bei",
    no: 14,
    name: "Baseline execution index",
    target: "≥ 0.95",
    explain: "Tasks finished ÷ tasks the baseline had finishing by the status date. Below 0.95 work is falling behind the baseline.",
  },
];

export const SCHEDULE_CHECK_META: Record<ScheduleCheckId, ScheduleCheckMeta> = Object.fromEntries(
  SCHEDULE_CHECKS.map((c) => [c.id, c])
) as Record<ScheduleCheckId, ScheduleCheckMeta>;

// ------------------------------------------------------------------ input

export type LinkType = "FS" | "SS" | "FF" | "SF";

/** One task as the checks see it (dates are YYYY-MM-DD). */
export type QualityTask = {
  id: string;
  /** Project's Unique ID / P6 activity id from the last import. */
  uid: string | null;
  name: string;
  wbs: string | null;
  parent: string | null;
  /** Has subtasks: frames them, left out of the counts. */
  summary: boolean;
  /** Zero-length event. */
  milestone: boolean;
  start: string | null;
  finish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  progress: number;
  /** Finished: an actual finish, 100 %, or marked done. */
  complete: boolean;
  /** Under way or finished: an actual start or some progress. */
  started: boolean;
  /** Working days on the task's own calendar. */
  duration: number;
  /** MSP constraint code (ASAP, MSO, …); null = as soon as possible. */
  constraint: string | null;
  constraintDate: string | null;
  /** Total float in working days; null = outside the critical path calculation. */
  float: number | null;
  critical: boolean;
  baselineStart: string | null;
  baselineFinish: string | null;
  hasResources: boolean;
};

export type QualityLink = {
  pred: string;
  succ: string;
  type: LinkType;
  /** Working days (negative = lead). */
  lag: number;
};

/** A long delay on the first unfinished critical task, and where the finish went. */
export type CriticalPathTest = {
  taskId: string;
  taskName: string;
  /** Working days added to the task. */
  delayDays: number;
  finishBefore: string;
  finishAfter: string;
  /** Calendar days the project finish moved. */
  movedDays: number;
  pass: boolean;
};

/** A project's schedule at one moment, for the checks and the comparison. */
export type QualitySnapshot = {
  statusDate: string;
  /** Where the status date came from: the project's, the update's data date, or today. */
  statusDateFrom: "project" | "update" | "today";
  /** "Baseline", "Baseline 1" or the baseline's name; null = no saved baseline. */
  baselineName: string | null;
  /** Any resource assigned anywhere in the project. */
  resourceLoaded: boolean;
  tasks: QualityTask[];
  links: QualityLink[];
  /** Latest finish of the tasks. */
  finish: string | null;
  /** Latest finish in the baseline. */
  baselineFinish: string | null;
  /** Working days from the status date to the forecast finish (project calendar). */
  remainingDays: number | null;
  /** Working days from the forecast finish to the baseline finish (+ = ahead of it). */
  finishFloatDays: number | null;
  cpTest: CriticalPathTest | null;
};

// ------------------------------------------------------------------ output

export type CheckStatus = "pass" | "fail" | "na";

export type CheckTask = {
  id: string;
  name: string;
  wbs: string | null;
  /** Why this task is listed ("no successor", "62 days float", …). */
  detail: string;
};

export type CheckResult = {
  id: ScheduleCheckId;
  no: number;
  name: string;
  target: string;
  status: CheckStatus;
  /** The figure, as shown ("3 of 120 · 2.5%", "0.97", "Pass"). */
  result: string;
  /** Tasks or links found. */
  count: number;
  /** What they were counted out of. */
  total: number;
  /** count ÷ total, or the index (CPLI, BEI); null when not applicable. */
  value: number | null;
  /** Why it doesn't apply, or what the figure means. */
  note?: string;
  /** The tasks to look at, worst first (capped). */
  tasks: CheckTask[];
  /** Tasks found beyond the list. */
  more: number;
};

export type ScheduleCheckReport = {
  version: 1;
  statusDate: string;
  statusDateFrom: QualitySnapshot["statusDateFrom"];
  baselineName: string | null;
  /** Tasks counted (not summaries). */
  tasks: number;
  /** Of which unfinished. */
  incomplete: number;
  links: number;
  critical: number;
  finish: string | null;
  baselineFinish: string | null;
  checks: CheckResult[];
  passed: number;
  failed: number;
  /** Checks that don't apply (no baseline, no resources…). */
  na: number;
};

// ------------------------------------------------------------------ comparison

export type ReviewTask = { id: string; name: string; wbs: string | null };

/** What an update changed, the way a reviewer reads it before accepting it. */
export type UpdateReview = {
  version: 1;
  statusDateBefore: string | null;
  statusDateAfter: string;
  finishBefore: string | null;
  finishAfter: string | null;
  /** Calendar days the forecast finish moved (+ later). */
  finishShiftDays: number | null;
  criticalBefore: number;
  criticalAfter: number;
  becameCritical: ReviewTask[];
  becameCriticalCount: number;
  leftCritical: ReviewTask[];
  leftCriticalCount: number;
  /** Unfinished tasks that lost 5 or more working days of float. */
  floatEroded: (ReviewTask & { before: number; after: number })[];
  floatErodedCount: number;
  /** Actual dates that were already recorded and changed or were cleared: a red flag. */
  actualsChanged: (ReviewTask & { field: "start" | "finish"; before: string | null; after: string | null })[];
  actualsChangedCount: number;
  progressBack: (ReviewTask & { before: number; after: number })[];
  progressBackCount: number;
  /** Unfinished tasks whose duration changed (working days). */
  durationChanged: (ReviewTask & { before: number; after: number })[];
  durationChangedCount: number;
  links: { added: number; removed: number; changed: number; items: { pred: string; succ: string; what: string }[] };
  constraints: {
    added: number;
    removed: number;
    changed: number;
    items: (ReviewTask & { before: string | null; after: string | null })[];
  };
  /** The checks on the schedule before the update; null when it had no tasks. */
  checksBefore: { id: ScheduleCheckId; status: CheckStatus; result: string }[] | null;
  /** The checks on the updated schedule (task lists capped). */
  checks: ScheduleCheckReport;
};

export function parseUpdateReview(raw: string | null | undefined): UpdateReview | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as UpdateReview;
    return v && v.version === 1 && v.checks ? v : null;
  } catch {
    return null;
  }
}

/** Constraints that fix a date the logic can't move (DCMA "hard" constraints). */
export const HARD_CONSTRAINTS = new Set(["MSO", "MFO", "SNLT", "FNLT"]);

export const CONSTRAINT_LABELS: Record<string, string> = {
  ASAP: "As soon as possible",
  ALAP: "As late as possible",
  MSO: "Must start on",
  MFO: "Must finish on",
  SNET: "Start no earlier than",
  SNLT: "Start no later than",
  FNET: "Finish no earlier than",
  FNLT: "Finish no later than",
};
