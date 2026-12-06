import { z } from "zod";

import type { Task } from "@/modules/tasks/store";

export const TASK_PRIORITIES = ["low", "medium", "high", "critical"] as const;
export const TASK_STATUSES = [
  "todo",
  "in_progress",
  "blocked",
  "done",
  "cancelled",
  "na",
] as const;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date");

const optionalId = z
  .string()
  .trim()
  .transform((v) => v || null)
  .pipe(z.string().uuid().nullable());

export const createTaskSchema = z
  .object({
    project_id: z.string().uuid(),
    title: z.string().trim().min(1, "Title is required").max(200),
    description: z.string().trim().max(4000).default(""),
    priority: z.enum(TASK_PRIORITIES).default("medium"),
    start_date: z
      .string()
      .trim()
      .transform((v) => v || null)
      .pipe(isoDate.nullable()),
    end_date: z
      .string()
      .trim()
      .transform((v) => v || null)
      .pipe(isoDate.nullable()),
    parent_id: optionalId,
  })
  .refine((d) => !d.start_date || !d.end_date || d.end_date >= d.start_date, {
    message: "End date must be on or after start date",
    path: ["end_date"],
  });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const progressSchema = z
  .number({ error: "Progress must be a number" })
  .int("Progress must be a whole number")
  .min(0, "Progress must be between 0 and 100")
  .max(100, "Progress must be between 0 and 100");

export const updateTaskSchema = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
  status: z.enum(TASK_STATUSES).optional(),
  progress: progressSchema.optional(),
  qty_planned: z.number().min(0).nullable().optional(),
  qty_measured: z.number().min(0).nullable().optional(),
  qty_unit: z.string().trim().max(32).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  wbs_code: z.string().trim().max(64).nullable().optional(),
  milestone: z.boolean().optional(),
  calendar_id: z.string().uuid().nullable().optional(),
  constraint_type: z
    .enum(["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"])
    .nullable()
    .optional(),
  constraint_date: isoDate.nullable().optional(),
  /** Never moves the task; CPM float goes negative when it finishes after it. */
  deadline: isoDate.nullable().optional(),
  cost_amount: z.number().min(0).nullable().optional(),
  cost_code_id: z.string().trim().min(1).max(64).nullable().optional(),
  actual_start: isoDate.nullable().optional(),
  actual_finish: isoDate.nullable().optional(),
  /** Hours only — no story points. */
  estimate_hours: z.number().min(0).nullable().optional(),
  roadmap_horizon: z.enum(["now", "next", "later"]).nullable().optional(),
  target_quarter: z.string().trim().max(32).nullable().optional(),
  custom_fields: z.record(z.string(), z.string()).optional(),
  /** Automatic scheduling (1.23). */
  schedule_mode: z.enum(["manual", "auto"]).optional(),
  leveling_delay: z.number().min(0).max(3650).nullable().optional(),
  /** Project's Priority, 0–1000 (1.41); null = from priority. */
  level_priority: z.number().int().min(0).max(1000).nullable().optional(),
  /** Project's Active = No (1.45). */
  inactive: z.boolean().optional(),
  /** Switch a contract-date task to automatic anyway (asked first). */
  contract_ok: z.boolean().optional(),
  checklist: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1).max(500),
        done: z.boolean(),
      })
    )
    .optional(),
});

const optionalIsoDate = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((v) => v || null)
  .pipe(isoDate.nullable());

export const DATE_SOURCES = [
  "drawer",
  "table",
  "board",
  "gantt",
  "dependency",
  "what-if",
  "usage",
  "auto",
] as const;

/** "HH:MM" (part-day dates, 1.25); empty = none. Absent = keep the task's. */
const optionalTime = z
  .string()
  .trim()
  .regex(/^(\d{1,2}:\d{2})?$/, "Times are written as HH:MM, for example 13:00")
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));

export const changeTaskDatesSchema = z
  .object({
    taskId: z.string().min(1),
    version: z.number().int().min(1),
    start_date: optionalIsoDate,
    end_date: optionalIsoDate,
    start_time: optionalTime,
    end_time: optionalTime,
    /** "4h", "1.5d" or "3": sets the finish from the start (part-day dates). */
    duration: z.string().trim().max(20).optional(),
    reason: z
      .string()
      .trim()
      .max(500, "Keep the reason under 500 characters")
      .default(""),
    source: z.enum(DATE_SOURCES).default("drawer"),
  })
  .refine((d) => !d.start_date || !d.end_date || d.end_date >= d.start_date, {
    message: "Due date must be on or after start date",
    path: ["end_date"],
  });

export const setDependenciesSchema = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
  dependencies: z
    .array(
      z.object({
        depends_on_task_id: z.string().min(1),
        type: z.enum(["FS", "SS", "FF", "SF"]).default("FS"),
        lag_days: z
          .number()
          .int("Lag must be whole days")
          .min(-365, "Lag must be within ±365 days")
          .max(365, "Lag must be within ±365 days")
          .default(0),
        /** "h": a lag given in hours, kept exactly in lag_hours (1.25). */
        lag_unit: z.enum(["d", "h", "ed", "eh"]).nullable().optional(),
        lag_hours: z
          .number()
          .min(-8760, "Lag must be within ±8760 hours")
          .max(8760, "Lag must be within ±8760 hours")
          .nullable()
          .optional(),
      })
    )
    .max(50),
});

export const ballInCourtSchema = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
  userId: z
    .string()
    .trim()
    .nullable()
    .transform((v) => v || null),
});

export const setAssigneeSchema = ballInCourtSchema;

export const deleteTaskSchema = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1).optional(),
});

export type TaskPatch = Pick<
  Partial<Task>,
  | "status"
  | "progress"
  | "qty_planned"
  | "qty_measured"
  | "qty_unit"
  | "title"
  | "description"
  | "checklist"
  | "priority"
  | "wbs_code"
  | "milestone"
  | "calendar_id"
  | "constraint_type"
  | "constraint_date"
  | "deadline"
  | "cost_amount"
  | "cost_code_id"
  | "actual_start"
  | "actual_finish"
  | "estimate_hours"
  | "roadmap_horizon"
  | "target_quarter"
  | "custom_fields"
  | "schedule_mode"
  | "leveling_delay"
  | "level_priority"
  | "inactive"
>;

/** Fields in `patch` whose values differ from `task`. */
export function changedTaskFields(
  task: Task,
  patch: TaskPatch
): (keyof TaskPatch)[] {
  return (Object.keys(patch) as (keyof TaskPatch)[]).filter((key) => {
    const next = patch[key];
    if (next === undefined) return false;
    return JSON.stringify(next) !== JSON.stringify(task[key]);
  });
}
