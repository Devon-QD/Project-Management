import type { DependencyType, TaskPriority } from "@/modules/tasks/store";

export const IMPORT_FORMATS = [
  "msp_xml",
  "mpp",
  "csv",
  "excel",
  "p6_xer",
  "p6_xml",
] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

export const IMPORT_MODES = ["append", "match", "replace"] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];
/** Typed confirm for replace-schedule. Case-sensitive. */
export const REPLACE_CONFIRM_TEXT = "REPLACE";

/** CSV/Excel header → PM-TU field. Keys match `csv-schedule` column slots. */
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
export type CsvRemap = Partial<Record<CsvRemapKey, string>>;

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

export type CanonicalPredecessor = {
  uid: number;
  type: DependencyType;
  lagDays: number;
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
  predecessors: CanonicalPredecessor[];
  baselineStart: string | null;
  baselineFinish: string | null;
  constraintType: number | null;
  constraintDate: string | null;
  cost: number | null;
  customFields: Record<string, string>;
  actualStart?: string | null;
  actualFinish?: string | null;
};

export type CanonicalCalendar = {
  uid: number;
  name: string;
  isBase: boolean;
  hoursPerDay: number;
  /** Sunday = 0 … Saturday = 6 */
  weekdays: boolean[];
  exceptions: { date: string; name: string; working: boolean }[];
};

export type CanonicalResource = {
  uid: number;
  name: string;
  type: "work" | "material" | "cost";
  calendarUid: number | null;
  maxUnits: number | null;
  standardRate: number | null;
};

export type CanonicalAssignment = {
  taskUid: number;
  resourceUid: number;
  units: number;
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
  /** Present for CSV/Excel so the Mapping step can remap headers. */
  csvHeaders?: string[];
  csvRemap?: CsvRemap;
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

export const MAX_IMPORT_TASKS = 500;
export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

/** Fields that stay in PM-TU on XML export (shown on the confirmation dialog). */
export const EXPORT_STAYS_IN_PMTU = [
  "Ball in court",
  "Contract clause / FIDIC time-bar",
  "Procurement packages",
  "Comments and checklist",
  "Date-lock (contractual)",
  "Overdue flags",
  "Native .mpp write (MPXJ 16.11 has no MPPWriter — XML is the write path)",
] as const;
