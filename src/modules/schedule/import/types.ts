import { IMPORT_MAX_TASKS_DEFAULT } from "@/modules/schedule/import/limits";
import type { EffortType } from "@/lib/schedule/effort";
import type { Contour } from "@/lib/schedule/contours";
import type { MspRecurringData } from "@/lib/schedule/recurrence";
import type { TimeRange, WeekTimes } from "@/lib/schedule/working-time";
import type { DependencyType, TaskPriority } from "@/modules/tasks/store";

export const IMPORT_FORMATS = [
  "msp_xml",
  "mpp",
  "mpx",
  "mpt",
  "asta",
  "phoenix",
  "ganttproject",
  "planner",
  "csv",
  "excel",
  "p6_xer",
  "p6_xml",
] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

/**
 * Formats routed through Java MPXJ → MSPDI → parseMspProject (no parallel mapper).
 * P6 XER / cheap P6 XML stay on Node parsers (work without JRE).
 */
export const MPXJ_CONVERT_FORMATS = [
  "mpp",
  "mpx",
  "mpt",
  "asta",
  "phoenix",
  "ganttproject",
  "planner",
] as const;
export type MpxjConvertFormat = (typeof MPXJ_CONVERT_FORMATS)[number];

/** Extension → ImportFormat for MPXJ convert path. */
export const MPXJ_CONVERT_EXT: Record<string, MpxjConvertFormat> = {
  mpp: "mpp",
  mpt: "mpt",
  mpx: "mpx",
  pp: "asta",
  ppx: "phoenix",
  gan: "ganttproject",
  planner: "planner",
};

export function isMpxjConvertFormat(
  format: ImportFormat
): format is MpxjConvertFormat {
  return (MPXJ_CONVERT_FORMATS as readonly string[]).includes(format);
}

export const IMPORT_MODES = ["append", "match", "replace"] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];
/** Typed confirm for replace-schedule. Case-sensitive. */
export const REPLACE_CONFIRM_TEXT = "REPLACE";

/** CSV/Excel header → EdgeProjects field. Keys match `csv-schedule` column slots. */
export const CSV_REMAP_KEYS = [
  "title",
  "start",
  "finish",
  "wbs",
  "parent",
  "predecessors",
  "percent",
  "resource",
  "constraint",
  "constraintDate",
  "id",
  "actualStart",
  "actualFinish",
] as const;
export type CsvRemapKey = (typeof CSV_REMAP_KEYS)[number];
/** Header names as they appear in the file (not lowercased). */
export type CsvDateOrder = "dmy" | "mdy";
export type CsvRemap = Partial<Record<CsvRemapKey, string>> & {
  /** Slash dates like 04/02/2026: day/month (default, T&T) or month/day. */
  dateOrder?: CsvDateOrder;
  /** Excel worksheet name to read (default: first visible schedule-like sheet). */
  sheet?: string;
};

export type FieldMapRow = {
  source: string;
  target: string;
  required: boolean;
  /** MSP XML tags are fixed; CSV/P6 will set this true. */
  remappable: boolean;
  remapKey?: CsvRemapKey;
};

/** Per-task file dates vs our CPM (file dates are kept on apply). */
export type TaskCpmDelta = {
  uid: number;
  name: string;
  fileStart: string | null;
  fileFinish: string | null;
  cpmStart: string | null;
  cpmFinish: string | null;
  startShiftDays: number | null;
  finishShiftDays: number | null;
};

export type UnsupportedField = {
  area: "project" | "task" | "resource" | "assignment" | "calendar";
  field: string;
  count: number;
  sample: string | null;
};

export type RecomputedField = {
  field: string;
  reason: string;
};

/** Pre-import issue severity — errors block apply; warnings need ack/awareness; info is informational. */
export const VALIDATION_SEVERITIES = ["error", "warning", "info"] as const;
export type ValidationSeverity = (typeof VALIDATION_SEVERITIES)[number];

export type ValidationIssue = {
  severity: ValidationSeverity;
  code: string;
  message: string;
  area?: UnsupportedField["area"] | "dependency";
  uid?: number;
  sample?: string | null;
  /**
   * When a mass of unsupported:* rows is collapsed into one summary,
   * children hold the full per-field detail (UI expand + report appendix).
   */
  children?: ValidationIssue[];
};

/** Cheap aggregate preview stats (counts + span + integrity signals). */
export type ImportPreviewStats = {
  taskCount: number;
  calendarCount: number;
  resourceCount: number;
  assignmentCount: number;
  milestoneCount: number;
  summaryCount: number;
  spanStart: string | null;
  spanEnd: string | null;
  /** Inclusive calendar days from spanStart→spanEnd; null when undated. */
  spanCalendarDays: number | null;
  costTotal: number | null;
  duplicateUidCount: number;
  invalidDateCount: number;
  circularDepCount: number;
  criticalTaskCount: number;
  truncated: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  /** False when any error-severity issue is present. */
  canApply: boolean;
};

export type ImportValidationReport = {
  issues: ValidationIssue[];
  stats: ImportPreviewStats;
};

export type CanonicalPredecessor = {
  uid: number;
  type: DependencyType;
  lagDays: number;
  /** Percent-of-predecessor lag, resolved to days by resolveLagNotes. */
  lagPercent?: number;
  /** Lag was converted (elapsed / hours / weeks / percent) — not exact. */
  lagApprox?: boolean;
  /**
   * Part-day dates (1.25): a lag in working hours or minutes, or a part
   * day, kept exactly in hours (`lagDays` is then the nearest whole days).
   */
  lagHours?: number;
  /** An elapsed lag (1.36): `lagHours` is then clock hours, shown in "eh" or "ed". */
  lagElapsed?: "ed" | "eh";
};

/** One of a task's Project baselines (1.38). */
export type CanonicalBaseline = {
  /** 0 = Baseline, 1–10 = Baseline 1 to Baseline 10. */
  number: number;
  start: string | null;
  finish: string | null;
  /** Working hours (Project's baseline duration). */
  durationHours: number | null;
  workHours: number | null;
  cost: number | null;
};

export type CanonicalTask = {
  uid: number;
  id: number;
  name: string;
  notes: string;
  wbs: string;
  outlineLevel: number;
  start: string | null;
  finish: string | null;
  percent: number;
  priority: TaskPriority;
  milestone: boolean;
  summary: boolean;
  calendarUid: number | null;
  /** An elapsed duration (1.36, Project's "ed"/"eh"); absent = working time. */
  elapsedDuration?: boolean;
  predecessors: CanonicalPredecessor[];
  baselineStart: string | null;
  baselineFinish: string | null;
  /**
   * Microsoft Project's baselines (1.38): Baseline (0) and Baseline 1–10,
   * each with what the file gives of its dates, duration, work and cost.
   * Absent = the format has no numbered baselines.
   */
  baselines?: CanonicalBaseline[];
  constraintType: number | null;
  constraintDate: string | null;
  /**
   * Microsoft Project `<Deadline>` (YYYY-MM-DD). Null = the file says none;
   * absent = the format has no deadlines (re-import keeps ours).
   */
  deadline?: string | null;
  cost: number | null;
  customFields: Record<string, string>;
  actualStart?: string | null;
  actualFinish?: string | null;
  /**
   * Part-day dates (1.25): the times of day the file gives ("HH:MM"),
   * stored only when they are not the calendar day's start or end. Absent
   * = the format has no times.
   */
  startTime?: string | null;
  finishTime?: string | null;
  actualStartTime?: string | null;
  actualFinishTime?: string | null;
  /** MS Project task type (`<Type>`), null when the file has none. */
  effortType?: EffortType | null;
  /** `<EffortDriven>`; null when the file has none. */
  effortDriven?: boolean | null;
  /** `<Work>` in hours. */
  workHours?: number | null;
  /** `<OvertimeWork>` in hours (part of the work). */
  overtimeHours?: number | null;
  /**
   * Microsoft Project `<Recurring>1</Recurring>` on a summary: its subtasks
   * are the occurrences of a recurring task. The pattern comes from
   * `recurringData` when the file has one, else from the occurrence dates.
   */
  recurring?: boolean;
  recurringData?: MspRecurringData | null;
  /**
   * A split task's pieces (lib/schedule/segments.ts), read from the gaps in
   * its assignments' hours by day. [] = the file shows it in one piece;
   * absent = the file cannot say (re-import keeps ours).
   */
  segments?: { start: string; finish: string }[];
  /**
   * Microsoft Project `<Manual>` (1.23): true = manually scheduled, false =
   * automatic. Absent = the file does not say (the task stays manual, or
   * keeps its mode on re-import).
   */
  manual?: boolean;
  /**
   * `<LevelingDelay>` in working days; null = the file says none, absent =
   * the format has none (re-import keeps ours).
   */
  levelingDelayDays?: number | null;
  /**
   * `<Priority>` when it says more than `priority` (1.41): 0–1000; null =
   * the number `priority` stands for (500 is medium), absent = the format
   * has none.
   */
  levelPriority?: number | null;
  /** `<Active>0</Active>` (1.45): in the plan, out of the schedule; absent = the format has none. */
  inactive?: boolean;
};

export type CanonicalCalendar = {
  uid: number;
  name: string;
  isBase: boolean;
  hoursPerDay: number;
  /** Sunday = 0 … Saturday = 6 */
  weekdays: boolean[];
  exceptions: {
    date: string;
    name: string;
    working: boolean;
    /** Working hours on this date (Project's exception `<WorkingTimes>`). */
    times?: TimeRange[] | null;
  }[];
  /**
   * Shift hours per weekday, Sunday = 0 (Project's `<WorkingTimes>`; release
   * H). Null / absent = the file gave none: a day-based calendar.
   */
  workingTimes?: WeekTimes | null;
};

export type CanonicalRate = {
  /** YYYY-MM-DD; null = from the start. */
  effectiveFrom: string | null;
  standardRate: number;
  overtimeRate: number | null;
};

export type CanonicalResource = {
  uid: number;
  name: string;
  type: "work" | "material" | "cost";
  calendarUid: number | null;
  maxUnits: number | null;
  /** Per hour (work) or per unit (material). */
  standardRate: number | null;
  overtimeRate?: number | null;
  /** Currency units (Microsoft Project stores hundredths; parsed already). */
  costPerUse?: number | null;
  /** Rate table A, oldest first; the first row applies from the start. */
  rates?: CanonicalRate[];
  /** Rate tables B–E (`<RateTable>` 1–4), when the file has rates in them (1.40). */
  otherRates?: Partial<Record<"B" | "C" | "D" | "E", CanonicalRate[]>>;
  /**
   * `<AvailabilityPeriods>` (1.40): units over time, null dates = open.
   * Absent when the file has none or one period for all time.
   */
  availability?: { from: string | null; to: string | null; units: number }[];
};

export type CanonicalAssignment = {
  taskUid: number;
  resourceUid: number;
  units: number;
  /** `<Work>` in hours; null/absent = units × duration. */
  workHours?: number | null;
  /**
   * `<OvertimeWork>` in hours: the part of the work planned as overtime.
   * Only regular hours need days, so it shortens the task.
   */
  overtimeHours?: number | null;
  /** `<WorkContour>`; null/absent = flat (or contoured by hand: see `days`). */
  contour?: Contour | null;
  /** `<CostRateTable>` 1–4 as B–E (1.40); absent = A. */
  rateTable?: "B" | "C" | "D" | "E";
  /**
   * Days whose hours in `<TimephasedData>` differ from the contour (only
   * those: lib/schedule/timephased.ts `typedDaysFromTimephased`). With
   * overtime, each day's hours are split into regular and overtime in
   * the assignment's proportion.
   */
  days?: { date: string; hours: number; overtime_hours?: number | null }[];
};

/** A custom task field from the file (MS Project `<ExtendedAttributes>`, 1.22). */
export type CanonicalFieldDef = {
  /** The key the tasks' values sit under (CanonicalTask.customFields). */
  key: string;
  label: string;
  /** Project's own name for the field (Text1, Number3…). */
  fieldName: string;
  fieldType: "text" | "number" | "cost" | "date" | "flag" | "list";
  /** Kept only when pm-tu can work it out; else null and `formulaNote` says why. */
  formula: string | null;
  rollup: "none" | "sum" | "max" | "min" | "average";
  fieldId: string | null;
  /** A Duration field: values are working days. */
  duration?: boolean;
  formulaNote?: string | null;
};

export type CanonicalSchedule = {
  format: ImportFormat;
  name: string;
  minutesPerDay: number;
  projectCalendarUid: number | null;
  tasks: CanonicalTask[];
  calendars: CanonicalCalendar[];
  resources: CanonicalResource[];
  assignments: CanonicalAssignment[];
  mapping: FieldMapRow[];
  unsupported: UnsupportedField[];
  recomputed: RecomputedField[];
  warnings: string[];
  /** Custom task fields defined in the file (MS Project XML). */
  customFieldDefs?: CanonicalFieldDef[];
  /**
   * The file's status date / data date (YYYY-MM-DD): what its progress is
   * measured to (Project's Status Date, P6's data date). Absent or null =
   * the file does not say.
   */
  statusDate?: string | null;
  /**
   * True when some task IDs are row numbers, not IDs kept by the file
   * (a CSV without an ID column). Match then pairs tasks by WBS first.
   */
  rowUids?: boolean;
  /** Present for CSV/Excel so the Mapping step can remap headers. */
  csvHeaders?: string[];
  csvRemap?: CsvRemap;
  /** Excel: visible worksheet names in workbook order. */
  csvSheets?: string[];
  /** True when every slash date fits both day/month and month/day. */
  csvDateOrderAmbiguous?: boolean;
};

export const CSV_FIELD_MAP: FieldMapRow[] = [
  {
    source: "Name / Title",
    target: "Task title",
    required: true,
    remappable: true,
    remapKey: "title",
  },
  {
    source: "Start",
    target: "Start date",
    required: false,
    remappable: true,
    remapKey: "start",
  },
  {
    source: "Finish",
    target: "Finish date",
    required: false,
    remappable: true,
    remapKey: "finish",
  },
  {
    source: "WBS",
    target: "WBS code + parent",
    required: false,
    remappable: true,
    remapKey: "wbs",
  },
  {
    source: "Parent",
    target: "Parent (WBS or id)",
    required: false,
    remappable: true,
    remapKey: "parent",
  },
  {
    source: "Predecessors",
    target: "Links (3FS+2d)",
    required: false,
    remappable: true,
    remapKey: "predecessors",
  },
  {
    source: "% / PercentComplete",
    target: "Progress %",
    required: false,
    remappable: true,
    remapKey: "percent",
  },
  {
    source: "Resource",
    target: "Schedule resource",
    required: false,
    remappable: true,
    remapKey: "resource",
  },
  {
    source: "Constraint",
    target: "Constraint type",
    required: false,
    remappable: true,
    remapKey: "constraint",
  },
  {
    source: "Constraint Date",
    target: "Constraint date",
    required: false,
    remappable: true,
    remapKey: "constraintDate",
  },
  {
    source: "ID / UID",
    target: "Import UID",
    required: false,
    remappable: true,
    remapKey: "id",
  },
  {
    source: "Actual Start",
    target: "Actual start",
    required: false,
    remappable: true,
    remapKey: "actualStart",
  },
  {
    source: "Actual Finish",
    target: "Actual finish",
    required: false,
    remappable: true,
    remapKey: "actualFinish",
  },
];

/** Size cap for unsupported-field stash on the import batch (bytes of JSON). */
export const UNSUPPORTED_STASH_MAX_BYTES = 48 * 1024;

export const P6_FIELD_MAP: FieldMapRow[] = [
  {
    source: "TASK / Activity",
    target: "Task title + dates + %",
    required: true,
    remappable: false,
  },
  {
    source: "PROJWBS / WBS",
    target: "Parent + WBS code",
    required: false,
    remappable: false,
  },
  {
    source: "TASKPRED / Relationship",
    target: "Predecessors (type + lag)",
    required: false,
    remappable: false,
  },
  {
    source: "CALENDAR",
    target: "Working calendar (name)",
    required: false,
    remappable: false,
  },
  {
    source: "RSRC / TASKRSRC",
    target: "Resources + assignments",
    required: false,
    remappable: false,
  },
];

export const MSP_FIELD_MAP: FieldMapRow[] = [
  { source: "Name", target: "Task title", required: true, remappable: false },
  { source: "Start", target: "Start date", required: false, remappable: false },
  { source: "Finish", target: "Due date", required: false, remappable: false },
  {
    source: "PercentComplete",
    target: "Progress %",
    required: false,
    remappable: false,
  },
  {
    source: "OutlineLevel / WBS",
    target: "Parent + WBS code",
    required: false,
    remappable: false,
  },
  {
    source: "PredecessorLink",
    target: "Predecessors (type + lag)",
    required: false,
    remappable: false,
  },
  {
    source: "Priority",
    target: "Priority",
    required: false,
    remappable: false,
  },
  {
    source: "Milestone",
    target: "Milestone",
    required: false,
    remappable: false,
  },
  {
    source: "Notes",
    target: "Description",
    required: false,
    remappable: false,
  },
  {
    source: "CalendarUID",
    target: "Task / project calendar",
    required: false,
    remappable: false,
  },
  {
    source: "WeekDays / Exceptions",
    target: "Working calendar",
    required: false,
    remappable: false,
  },
  {
    source: "Resource / Assignment",
    target: "Resources + assignee",
    required: false,
    remappable: false,
  },
  {
    source: "Type / EffortDriven / Work",
    target: "Keep duration, crew size or hours + work hours",
    required: false,
    remappable: false,
  },
  {
    source: "OvertimeWork",
    target: "Overtime hours on each assignment (shorten the task)",
    required: false,
    remappable: false,
  },
  {
    source: "Baseline Start/Finish",
    target: "Baseline dates",
    required: false,
    remappable: false,
  },
  {
    source: "ConstraintType / ConstraintDate",
    target: "Constraint",
    required: false,
    remappable: false,
  },
  {
    source: "Deadline",
    target: "Deadline (marker on the Gantt)",
    required: false,
    remappable: false,
  },
  {
    source: "Manual",
    target: "Scheduling (manual or automatic)",
    required: false,
    remappable: false,
  },
  {
    source: "LevelingDelay",
    target: "Levelling delay (working days)",
    required: false,
    remappable: false,
  },
  {
    source: "Cost / FixedCost",
    target: "Task cost (not budget)",
    required: false,
    remappable: false,
  },
  {
    source: "ExtendedAttribute",
    target: "Task custom fields",
    required: false,
    remappable: false,
  },
  {
    source: "ActualStart / ActualFinish",
    target: "Actual start / finish",
    required: false,
    remappable: false,
  },
];

/**
 * Default task cap (1.27.0: was 5,000). Enterprise programmes run to tens of
 * thousands of lines; the Gantt is virtualised. The cap in force comes from
 * PM_TU_IMPORT_MAX_TASKS (limits.ts); this is what the wizard shows.
 */
export const MAX_IMPORT_TASKS = IMPORT_MAX_TASKS_DEFAULT;

/** Fields that stay in EdgeProjects on XML export (shown on the confirmation dialog). */
export const EXPORT_STAYS_IN_PMTU = [
  "Ball in court",
  "Contract clause / FIDIC time-bar",
  "Procurement packages",
  "Comments and checklist",
  "Date-lock (contractual)",
  "Overdue flags",
  "Native .mpp write (MPXJ 16.11 has no MPPWriter — MSPDI XML and optional XER are the write paths)",
] as const;

/**
 * Match-mode re-import protection (Agent B / brief §9).
 * Full matrix + helpers: `./protection` (`FIELD_PROTECTION_MATRIX`).
 * Diff + selective apply: `diffScheduleImport`, `applyScheduleDiffSelection`.
 */
export const IMPORT_MATCH_PROTECTION_SUMMARY = [
  "Never auto-wipe comments, documents, procurement links, contracts, checklist, or ball-in-court",
  "Skip schedule field updates on date-locked, time-bar, contract, and auto-generated tasks",
  "Never soft-delete locked / time-bar / contract / auto-generated tasks",
  "Removals of tasks with comments, documents, or procurement require confirmRemovals",
] as const;
