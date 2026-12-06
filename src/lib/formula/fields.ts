/**
 * Custom field definitions (`custom_field_defs`) as the formula engine sees
 * them, and the built-in fields a formula can read. Pure: the Gantt, the
 * formula box, the server and the Project XML import all share it.
 */
import type { StaticType } from "@/lib/formula/functions";
import type { IndicatorSpec } from "@/lib/formula/indicators";

export const FIELD_TYPES = ["text", "number", "cost", "date", "flag", "list"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** What a formula field can give. */
export const FORMULA_TYPES = ["number", "cost", "text", "date", "flag"] as const;
export type FormulaType = (typeof FORMULA_TYPES)[number];

export const FIELD_SCOPES = ["project", "task"] as const;
export type FieldScope = (typeof FIELD_SCOPES)[number];

/** How a summary task shows a field: its own value (none) or one worked out from its subtasks. */
export const ROLLUPS = ["none", "sum", "max", "min", "average"] as const;
export type Rollup = (typeof ROLLUPS)[number];

export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: "Text",
  number: "Number",
  cost: "Cost",
  date: "Date",
  flag: "Yes/No",
  list: "List",
};

export const ROLLUP_LABEL: Record<Rollup, string> = {
  none: "Own value",
  sum: "Sum of subtasks",
  max: "Largest of subtasks",
  min: "Smallest of subtasks",
  average: "Average of subtasks",
};

/** The roll-ups that make sense for a type (Max/Min of dates are latest/earliest; flags: any/all). */
export function rollupsFor(type: FieldType): Rollup[] {
  if (type === "number" || type === "cost") return ["none", "sum", "max", "min", "average"];
  if (type === "date" || type === "flag") return ["none", "max", "min"];
  return ["none"];
}

/** A stored definition (columns of `custom_field_defs`). */
export type CustomFieldDef = {
  id: string;
  key: string;
  label: string;
  /** text | number | cost | date | flag | list (rows from before 1.22 hold "text"). */
  field_type: string;
  /** Null on rows from before 1.22: those are project fields. */
  scope?: FieldScope | null;
  /** Set = a formula field whose result is `field_type`. */
  formula?: string | null;
  indicators?: IndicatorSpec | null;
  /** List fields: the choices. */
  options?: string[] | null;
  rollup?: Rollup | null;
  /** Places shown after the point for numbers and costs; null = as needed (costs: 2). */
  decimals?: number | null;
};

export function fieldTypeOf(def: Pick<CustomFieldDef, "field_type">): FieldType {
  return (FIELD_TYPES as readonly string[]).includes(def.field_type) ? (def.field_type as FieldType) : "text";
}

export function scopeOf(def: Pick<CustomFieldDef, "scope">): FieldScope {
  return def.scope === "task" ? "task" : "project";
}

export function isFormula(def: Pick<CustomFieldDef, "formula">): boolean {
  return Boolean(def.formula && def.formula.trim());
}

export function rollupOf(def: Pick<CustomFieldDef, "rollup" | "field_type">): Rollup {
  const r = def.rollup ?? "none";
  return rollupsFor(fieldTypeOf(def)).includes(r) ? r : "none";
}

export function staticTypeOf(type: FieldType): StaticType {
  if (type === "cost") return "number";
  if (type === "list") return "text";
  return type;
}

/** Lookup key for a field name: case, spaces and underscores do not matter. */
export function normName(name: string): string {
  return name.toLowerCase().replace(/[\s_]+/g, "");
}

export type BuiltinField = {
  /** Stable id the server's row source provides a getter for. */
  id: string;
  /** As written in a formula, e.g. "Total Slack". */
  name: string;
  aliases?: string[];
  type: StaticType;
  help: string;
  /** Dates that mean the end of the day (Finish, Deadline): see FDate.end. */
  endOfDay?: boolean;
};

export const TASK_FIELDS: readonly BuiltinField[] = [
  { id: "name", name: "Name", type: "text", help: "Task name" },
  { id: "start", name: "Start", type: "date", help: "Start date" },
  { id: "finish", name: "Finish", type: "date", help: "Finish date", endOfDay: true },
  { id: "duration", name: "Duration", type: "number", help: "Working days" },
  { id: "percent", name: "% Complete", aliases: ["Percent Complete", "%Complete", "PercentComplete"], type: "number", help: "0 to 100" },
  { id: "cost", name: "Cost", type: "number", help: "Schedule cost (resources and the task's own cost; summaries add up their subtasks)" },
  { id: "work", name: "Work", type: "number", help: "Planned hours" },
  { id: "baseline_start", name: "Baseline Start", type: "date", help: "Baseline start date" },
  { id: "baseline_finish", name: "Baseline Finish", type: "date", help: "Baseline finish date", endOfDay: true },
  { id: "baseline_duration", name: "Baseline Duration", type: "number", help: "Working days in the latest baseline (blank for one saved before 1.38)" },
  { id: "baseline_work", name: "Baseline Work", type: "number", help: "Planned hours in the latest baseline (blank for one saved before 1.38)" },
  { id: "baseline_cost", name: "Baseline Cost", type: "number", help: "Cost as planned in the latest baseline (blank for one saved before 1.38)" },
  { id: "deadline", name: "Deadline", type: "date", help: "Deadline (a contract's when the task has one)", endOfDay: true },
  { id: "total_slack", name: "Total Slack", aliases: ["Total Float"], type: "number", help: "Working days the task can slip before the project finish moves (negative = late)" },
  { id: "free_slack", name: "Free Slack", aliases: ["Free Float"], type: "number", help: "Working days the task can slip before the next task moves" },
  { id: "critical", name: "Critical", type: "flag", help: "On the critical path" },
  { id: "milestone", name: "Milestone", type: "flag", help: "A milestone" },
  { id: "summary", name: "Summary", type: "flag", help: "Has subtasks" },
  { id: "actual_start", name: "Actual Start", type: "date", help: "Actual start" },
  { id: "actual_finish", name: "Actual Finish", type: "date", help: "Actual finish", endOfDay: true },
  { id: "status", name: "Status", type: "text", help: "Not started, In progress, Done…" },
  { id: "priority", name: "Priority", type: "text", help: "Low, Medium, High or Critical" },
  { id: "resource_names", name: "Resource Names", aliases: ["Assignee"], type: "text", help: "Who the task is assigned to" },
  { id: "wbs", name: "WBS", type: "text", help: "WBS code" },
  { id: "outline_level", name: "Outline Level", type: "number", help: "1 for top-level tasks" },
  { id: "finish_variance", name: "Finish Variance", type: "number", help: "Working days the finish is after the baseline finish (negative = early)" },
  { id: "start_variance", name: "Start Variance", type: "number", help: "Working days the start is after the baseline start" },
  { id: "cost_variance", name: "Cost Variance", type: "number", help: "Cost minus Baseline Cost (positive = over)" },
  { id: "work_variance", name: "Work Variance", type: "number", help: "Work minus Baseline Work, in hours" },
  { id: "today", name: "Current Date", aliases: ["Status Date", "Today"], type: "date", help: "Today" },
];

export const PROJECT_FIELDS: readonly BuiltinField[] = [
  { id: "name", name: "Name", type: "text", help: "Project name" },
  { id: "code", name: "Code", type: "text", help: "Project code" },
  { id: "status", name: "Status", type: "text", help: "Draft, Active, On hold, Completed or Cancelled" },
  { id: "health", name: "Health", type: "text", help: "On track, At risk, Delayed or No data" },
  { id: "start", name: "Start", type: "date", help: "First task start (or the project's start date)" },
  { id: "finish", name: "Finish", type: "date", help: "Last task finish (or the project's end date)", endOfDay: true },
  { id: "percent", name: "% Complete", aliases: ["Percent Complete", "%Complete", "PercentComplete"], type: "number", help: "0 to 100, weighted by duration" },
  { id: "cost", name: "Cost", type: "number", help: "Schedule cost of all tasks" },
  { id: "work", name: "Work", type: "number", help: "Planned hours of all tasks" },
  { id: "baseline_finish", name: "Baseline Finish", type: "date", help: "Latest baseline finish", endOfDay: true },
  { id: "finish_variance", name: "Finish Variance", type: "number", help: "Working days the finish is after the baseline finish" },
  { id: "tasks", name: "Tasks", type: "number", help: "Number of tasks (not summaries)" },
  { id: "overdue_tasks", name: "Overdue Tasks", type: "number", help: "Open tasks past their finish" },
  { id: "today", name: "Current Date", aliases: ["Status Date", "Today"], type: "date", help: "Today" },
];

export function builtinFields(scope: FieldScope): readonly BuiltinField[] {
  return scope === "task" ? TASK_FIELDS : PROJECT_FIELDS;
}

const BUILTIN_INDEX = new Map<FieldScope, Map<string, BuiltinField>>(
  FIELD_SCOPES.map((scope) => [
    scope,
    new Map(builtinFields(scope).flatMap((f) => [f.name, ...(f.aliases ?? [])].map((n) => [normName(n), f] as const))),
  ])
);

export function findBuiltin(scope: FieldScope, name: string): BuiltinField | null {
  return BUILTIN_INDEX.get(scope)!.get(normName(name)) ?? null;
}

/** Custom fields of a scope a formula can refer to, by label or key. */
export function customIndex(defs: readonly CustomFieldDef[], scope: FieldScope) {
  const out = new Map<string, CustomFieldDef>();
  for (const d of defs) {
    if (scopeOf(d) !== scope) continue;
    out.set(normName(d.key), d);
  }
  // Labels win over keys (a key that equals another field's label is rare and the label is what people type).
  for (const d of defs) {
    if (scopeOf(d) !== scope) continue;
    out.set(normName(d.label), d);
  }
  return out;
}

/** "Finsh" → "Finish": the closest known field name, for "did you mean". */
export function closestName(name: string, candidates: readonly string[]): string | null {
  const target = normName(name);
  let best: string | null = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = editDistance(target, normName(c));
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best && bestD <= Math.max(2, Math.floor(target.length / 3)) ? best : null;
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 6) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** Field keys: lower case letters, digits and underscores, from a label. */
export function keyFromLabel(label: string): string {
  const k = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return k || "field";
}
