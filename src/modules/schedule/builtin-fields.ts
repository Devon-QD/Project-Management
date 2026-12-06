/**
 * Built-in task fields as Gantt columns, filter fields and Group by fields
 * (1.37), as in Microsoft Project's table: Total Float, Baseline Finish,
 * Finish Variance, Predecessors, Resource Names, Work, Cost and the rest.
 *
 * Each one travels as a field keyed "@<id>" with a definition shaped like a
 * custom field's, so the Gantt shows, sorts and filters it with the custom
 * field code. The server works the values out with the formula engine's
 * built-in fields ([Total Slack], [Cost]…), so a column and a formula that
 * reads the same field always agree.
 *
 * Pure (no I/O): the Gantt, print and the server share it.
 */
import type { CustomFieldDef, Rollup } from "@/lib/formula/fields";

export const BUILTIN_PREFIX = "@";

export type BuiltinFieldSpec = {
  /** The formula engine's built-in field id (lib/formula/fields.ts), or one of {@link EXTRA_BUILTINS}. */
  id: string;
  label: string;
  type: "text" | "number" | "cost" | "date" | "flag";
  /** Offered as a column (the rest the table already shows: Start, Finish…). */
  column: boolean;
  /** A group's total: added up, earliest/smallest, latest/largest; none = blank. */
  total?: Extract<Rollup, "sum" | "min" | "max">;
  help: string;
};

/** Fields the formula engine has no built-in for: worked out for columns only. */
export const EXTRA_BUILTINS = ["predecessors", "successors", "constraint"] as const;

export const BUILTIN_FIELDS: readonly BuiltinFieldSpec[] = [
  { id: "total_slack", label: "Total Float", type: "number", column: true, total: "min", help: "Working days a task can slip before the project finish moves" },
  { id: "free_slack", label: "Free Float", type: "number", column: true, total: "min", help: "Working days a task can slip before the next task moves" },
  { id: "baseline_start", label: "Baseline Start", type: "date", column: true, total: "min", help: "The baseline start" },
  { id: "baseline_finish", label: "Baseline Finish", type: "date", column: true, total: "max", help: "The baseline finish" },
  { id: "baseline_duration", label: "Baseline Duration", type: "number", column: true, help: "Working days in the latest baseline" },
  { id: "baseline_work", label: "Baseline Work (h)", type: "number", column: true, total: "sum", help: "Planned hours in the latest baseline" },
  { id: "baseline_cost", label: "Baseline Cost", type: "cost", column: true, total: "sum", help: "Cost as planned in the latest baseline" },
  { id: "start_variance", label: "Start Variance", type: "number", column: true, total: "max", help: "Working days the start is after the baseline start" },
  { id: "finish_variance", label: "Finish Variance", type: "number", column: true, total: "max", help: "Working days the finish is after the baseline finish" },
  { id: "actual_start", label: "Actual Start", type: "date", column: true, total: "min", help: "When work started" },
  { id: "actual_finish", label: "Actual Finish", type: "date", column: true, total: "max", help: "When work finished" },
  { id: "work", label: "Work (h)", type: "number", column: true, total: "sum", help: "Planned hours" },
  { id: "cost", label: "Cost", type: "cost", column: true, total: "sum", help: "Schedule cost: resources and the task's own cost" },
  { id: "cost_variance", label: "Cost Variance", type: "cost", column: true, total: "sum", help: "Cost minus Baseline Cost (positive = over)" },
  { id: "work_variance", label: "Work Variance (h)", type: "number", column: true, total: "sum", help: "Work minus Baseline Work" },
  { id: "resource_names", label: "Resource Names", type: "text", column: true, help: "Who the task is assigned to" },
  { id: "predecessors", label: "Predecessors", type: "text", column: true, help: "Tasks before it, by WBS number, as typed in the table (4FS+2d)" },
  { id: "successors", label: "Successors", type: "text", column: true, help: "Tasks after it, by WBS number" },
  { id: "constraint", label: "Constraint", type: "text", column: true, help: "Its constraint and date (SNET 2027-03-01)" },
  { id: "wbs", label: "WBS", type: "text", column: true, help: "WBS code" },
  { id: "critical", label: "Critical", type: "flag", column: true, help: "On the critical path" },
  { id: "deadline", label: "Deadline", type: "date", column: false, total: "max", help: "Deadline" },
  { id: "name", label: "Name", type: "text", column: false, help: "Task name" },
  { id: "start", label: "Start", type: "date", column: false, total: "min", help: "Start date" },
  { id: "finish", label: "Finish", type: "date", column: false, total: "max", help: "Finish date" },
  { id: "duration", label: "Duration", type: "number", column: false, help: "Working days" },
  { id: "percent", label: "% Complete", type: "number", column: false, help: "0 to 100" },
  { id: "status", label: "Status", type: "text", column: false, help: "To do, In progress, Done…" },
  { id: "priority", label: "Priority", type: "text", column: false, help: "Low, Medium, High or Critical" },
  { id: "milestone", label: "Milestone", type: "flag", column: false, help: "A milestone" },
  { id: "summary", label: "Summary", type: "flag", column: false, help: "Has subtasks" },
  { id: "outline_level", label: "Outline Level", type: "number", column: false, help: "1 for top-level tasks" },
];

const BY_ID = new Map(BUILTIN_FIELDS.map((f) => [f.id, f]));

export function builtinKey(id: string): string {
  return `${BUILTIN_PREFIX}${id}`;
}

export function isBuiltinKey(key: string | null | undefined): boolean {
  return typeof key === "string" && key.startsWith(BUILTIN_PREFIX);
}

/** The built-in field behind "@id", if there is one. */
export function builtinSpec(key: string): BuiltinFieldSpec | null {
  return isBuiltinKey(key) ? (BY_ID.get(key.slice(BUILTIN_PREFIX.length)) ?? null) : null;
}

/** Definitions the custom field code reads (display, sort, filter tests). */
export const BUILTIN_DEFS: readonly CustomFieldDef[] = BUILTIN_FIELDS.map((f) => ({
  id: builtinKey(f.id),
  key: builtinKey(f.id),
  label: f.label,
  field_type: f.type,
  scope: "task",
  formula: null,
  indicators: null,
  options: null,
  rollup: f.total ?? "none",
  decimals: null,
}));

/** "@" keys among a view's columns, conditions, sort and group, without repeats. */
export function builtinKeysIn(keys: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const k of keys) if (k && builtinSpec(k) && !out.includes(k)) out.push(k);
  return out;
}
