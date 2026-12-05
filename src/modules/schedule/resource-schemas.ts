import { z } from "zod";

import { EFFORT_TYPES } from "@/lib/schedule/effort";

/** Upper bound for units: 100 = 10,000% (a hundred crews). */
export const MAX_ASSIGNMENT_UNITS = 100;

const money = z.number().min(0).max(1_000_000_000);
const idOrNull = z.string().trim().min(1).max(64).nullable().optional();

export const RESOURCE_TYPE_LABEL = {
  work: "Person or crew",
  material: "Material",
  cost: "Cost",
} as const;

/** Most rate changes a resource can carry (Microsoft Project allows 25 per table). */
export const MAX_RATE_ROWS = 50;

/** One row of a resource's rate table; null date = from the start. */
export const rateRowSchema = z.object({
  effective_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Give each rate change a date.")
    .nullable(),
  standard_rate: money,
  overtime_rate: money.nullable().optional(),
});

export type RateRowInput = z.infer<typeof rateRowSchema>;

export const rateRowsSchema = z
  .array(rateRowSchema)
  .max(MAX_RATE_ROWS)
  .refine(
    (rows) => new Set(rows.map((r) => r.effective_from ?? "")).size === rows.length,
    "Two rates start on the same date."
  );

/** Fields a person sets on a schedule resource (create and edit). */
export const resourceFieldsSchema = z.object({
  name: z.string().trim().min(1, "Give the resource a name.").max(120),
  type: z.enum(["work", "material", "cost"]),
  user_id: idOrNull,
  calendar_id: idOrNull,
  /** 1 = 100% available. */
  max_units: z.number().min(0).max(MAX_ASSIGNMENT_UNITS).nullable().optional(),
  /** TT$ per hour (work) or per unit (material). */
  standard_rate: money.nullable().optional(),
  unit_label: z.string().trim().max(32).nullable().optional(),
  cost_per_use: money.nullable().optional(),
  cost_code_id: idOrNull,
  /** Most planned overtime hours a week (work resources). Null = no cap. */
  max_overtime_week: z.number().min(0, "The overtime cap can't be negative.").max(168).nullable().optional(),
  /**
   * The whole rate table. When given, it replaces the saved one and
   * `standard_rate` becomes the rate in force today.
   */
  rates: rateRowsSchema.optional(),
});

export type ResourceFields = z.infer<typeof resourceFieldsSchema>;

export const createResourceSchema = resourceFieldsSchema.extend({
  projectId: z.string().min(1),
});

export const updateResourceSchema = resourceFieldsSchema.partial().extend({
  resourceId: z.string().min(1),
});

export const assignmentRowSchema = z.object({
  resource_id: z.string().min(1),
  units: z.number().min(0).max(MAX_ASSIGNMENT_UNITS),
  work_hours: z.number().min(0).max(1_000_000).nullable().optional(),
  /** Planned overtime within the hours (release D). Omitted = keep what is saved. */
  overtime_hours: z.number().min(0).max(1_000_000).nullable().optional(),
});

/** The task-level effort settings saved with its assignments. */
export const taskEffortSchema = z.object({
  effort_type: z.enum(EFFORT_TYPES),
  effort_driven: z.boolean(),
  work_hours: z.number().min(0).max(10_000_000).nullable(),
  production_rate: z.number().min(0).max(1_000_000_000).nullable(),
});

export type TaskEffortFields = z.infer<typeof taskEffortSchema>;

export const setTaskAssignmentsSchema = z.object({
  taskId: z.string().min(1),
  rows: z
    .array(assignmentRowSchema)
    .max(200)
    .refine(
      (rows) => new Set(rows.map((r) => r.resource_id)).size === rows.length,
      "A resource can only be on a task once."
    ),
  effort: taskEffortSchema.optional(),
  version: z.number().int().min(1).optional(),
});
