import { z } from "zod";

import { EFFORT_TYPES } from "@/lib/schedule/effort";
import { MAX_SEGMENTS, SEGMENT_SOURCES } from "@/lib/schedule/segments";
import { HANDOVER_BODY_MAX } from "@/modules/handover/model";
import { PULSE_SUMMARY_MAX, TASK_PULSES } from "@/modules/tasks/activity";
import {
  CLOSE_REASON_LABEL,
  ENTRY_KIND_LABEL,
  EPISODE_LEVELS,
  type EpisodeSource,
} from "@/modules/tasks/episodes";
import { TASK_STATUSES } from "@/modules/tasks/schemas";
import {
  ANSWER_MAX,
  INPUT_REQUEST_STATUSES,
  QUESTION_MAX,
} from "@/modules/input-requests/model";

const depSchema = z.object({
  depends_on_task_id: z.string().min(1),
  type: z.enum(["FS", "SS", "FF", "SF"]).nullable(),
  lag_days: z.number().int().nullable().optional(),
  /** Hour lags (1.25.0+): exact hours; lag_days holds the nearest whole days. */
  lag_unit: z.enum(["d", "h", "ed", "eh"]).nullable().optional(),
  lag_hours: z.number().min(-8760).max(8760).nullable().optional(),
});

export const pmtuProjectSchema = z.object({
  id: z.string().uuid(),
  code: z.string().max(64),
  name: z.string().min(1).max(200),
  description: z.string().max(10_000).default(""),
  status: z
    .enum(["draft", "active", "on_hold", "completed", "cancelled"])
    .or(z.string()),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  health: z.enum(["green", "amber", "red"]).default("green"),
  procurement_enabled: z.boolean().default(true),
  procurement_on_schedule: z.boolean().default(true),
  auto_wbs_numbering: z.boolean().default(true),
  /** New tasks are manual or automatic (1.23.0+); absent = manual. */
  default_schedule_mode: z.enum(["manual", "auto"]).nullable().optional(),
  /** Task times and hour durations (1.25.0+); absent = off. */
  part_day_scheduling: z.boolean().nullable().optional(),
  /** Status date (1.35.0+); absent = today. */
  status_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  custom_fields: z.record(z.string(), z.string()).default({}),
  site_address: z.string().nullable().optional(),
  site_lat: z.number().nullable().optional(),
  site_lng: z.number().nullable().optional(),
});

/** A recurring task's pattern (task_recurrences columns); checked again on restore. */
const pmtuRecurrenceSchema = z.object({
  frequency: z.string().max(20),
  interval: z.number().int().min(1).max(999),
  workdays_only: z.boolean().nullable().optional(),
  weekdays: z.number().int().min(0).max(127).nullable().optional(),
  monthly_mode: z.string().max(20).nullable().optional(),
  month_day: z.number().int().min(1).max(31).nullable().optional(),
  month_nth: z.number().int().min(-1).max(5).nullable().optional(),
  month_weekday: z.number().int().min(0).max(6).nullable().optional(),
  start_date: z.string().max(10),
  end_mode: z.string().max(20),
  occurrence_count: z.number().int().min(1).max(10_000).nullable().optional(),
  end_date: z.string().max(10).nullable().optional(),
  duration_days: z.number().int().min(1).max(366),
  non_working: z.string().max(20),
  resource_ids: z.array(z.string().max(100)).max(50).default([]),
});

export const pmtuTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(500),
  description: z.string().max(20_000).default(""),
  status: z.string(),
  priority: z.enum(["low", "medium", "high", "critical"]).default("medium"),
  at_risk: z.boolean().nullable().optional(),
  assignee_name: z.string().nullable().optional(),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  baseline_start: z.string().nullable().optional(),
  baseline_due: z.string().nullable().optional(),
  progress: z.number().int().min(0).max(100).default(0),
  parent_id: z.string().nullable(),
  wbs_code: z.string().nullable().optional(),
  milestone: z.boolean().nullable().optional(),
  calendar_id: z.string().nullable().optional(),
  constraint_type: z.string().nullable().optional(),
  constraint_date: z.string().nullable().optional(),
  deadline: z.string().nullable().optional(),
  /** Manual or automatic (1.23.0+); absent = manual. */
  schedule_mode: z.enum(["manual", "auto"]).nullable().optional(),
  /** Levelling delay in working days (1.23.0+). */
  leveling_delay: z.number().min(0).max(3650).nullable().optional(),
  level_priority: z.number().int().min(0).max(1000).nullable().optional(),
  inactive: z.boolean().nullable().optional(),
  /** Elapsed duration (1.36.0+). */
  elapsed_duration: z.boolean().nullable().optional(),
  /** Part-day times (1.25.0+), "HH:MM". */
  start_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  end_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  actual_start_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  actual_finish_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  cost_amount: z.number().nullable().optional(),
  actual_start: z.string().nullable().optional(),
  actual_finish: z.string().nullable().optional(),
  import_uid: z.string().nullable().optional(),
  effort_type: z.enum(EFFORT_TYPES).nullable().optional(),
  effort_driven: z.boolean().nullable().optional(),
  work_hours: z.number().min(0).nullable().optional(),
  production_rate: z.number().min(0).nullable().optional(),
  /** Kept on restore only when that cost code exists in the target org. */
  cost_code_id: z.string().nullable().optional(),
  custom_fields: z.record(z.string(), z.string()).default({}),
  dependencies: z.array(depSchema).default([]),
  /** Recurring tasks (1.18+); absent in older packages. */
  recurrence: pmtuRecurrenceSchema.nullable().optional(),
  occurrence_of: z.string().nullable().optional(),
  occurrence_index: z.number().int().min(1).max(10_000).nullable().optional(),
  /** A split task's pieces (1.19.0+); absent = in one piece. */
  segments: z
    .array(
      z.object({
        start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        finish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        reason: z.string().max(300).nullable().optional(),
        source: z.enum(SEGMENT_SOURCES).nullable().optional(),
      })
    )
    .max(MAX_SEGMENTS)
    .optional(),
});

const pmtuTimeRange = z.object({
  from: z.string().regex(/^\d{1,2}:\d{2}$/),
  to: z.string().regex(/^\d{1,2}:\d{2}$/),
});

export const pmtuCalendarSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  msp_uid: z.number().int().nullable(),
  name: z.string().min(1).max(200),
  is_project_calendar: z.boolean(),
  hours_per_day: z.number().positive().max(24),
  weekdays: z.array(
    z.object({ day: z.number().int().min(0).max(6), working: z.boolean() })
  ),
  exceptions: z.array(
    z.object({
      date: z.string(),
      name: z.string(),
      working: z.boolean(),
      /** Working hours on this date (release H). */
      times: z.array(pmtuTimeRange).max(12).nullish(),
    })
  ),
  /** Shift hours per weekday, 0 = Sunday (release H). Absent = day-based. */
  working_times: z.array(z.array(pmtuTimeRange).max(12)).length(7).nullish(),
});

export const pmtuResourceSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  msp_uid: z.number().int().nullable(),
  name: z.string().min(1).max(200),
  type: z.enum(["work", "material", "cost"]),
  user_id: z
    .union([z.string(), z.null()])
    .optional()
    .transform(() => null as null),
  calendar_id: z.string().nullable(),
  max_units: z.number().nullable().optional(),
  standard_rate: z.number().nullable().optional(),
  unit_label: z.string().max(32).nullable().optional(),
  cost_per_use: z.number().min(0).nullable().optional(),
  /** Most planned overtime hours a week (1.21.0+); absent = no cap. */
  max_overtime_week: z.number().min(0).max(168).nullable().optional(),
  /** Kept on restore only when that cost code exists in the target org. */
  cost_code_id: z.string().nullable().optional(),
  /** Rate table (1.7.0+); older packages have none and keep standard_rate only. */
  rates: z
    .array(
      z.object({
        effective_from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
        standard_rate: z.number().min(0),
        overtime_rate: z.number().min(0).nullable().optional(),
        /** Project's table B–E (1.40); absent = A. */
        rate_table: z.enum(["A", "B", "C", "D", "E"]).nullable().optional(),
      })
    )
    .max(1000)
    .optional(),
  /** Units over time (1.40); absent = Max units for all time. */
  availability: z
    .array(
      z.object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        units: z.number().min(0).max(100),
      })
    )
    .max(50)
    .nullable()
    .optional(),
});

export const pmtuAssignmentSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  task_id: z.string().min(1),
  resource_id: z.string().min(1),
  units: z.number(),
  work_hours: z.number().min(0).nullable().optional(),
  /** Planned overtime within the work (1.21.0+); absent = none. */
  overtime_hours: z.number().min(0).nullable().optional(),
  /** Work contour (lib/schedule/contours.ts); absent = flat. */
  contour: z.string().max(40).nullable().optional(),
  /** The resource's rate table B–E it is costed at (1.40); absent = A. */
  rate_table: z.enum(["A", "B", "C", "D", "E"]).nullable().optional(),
  /** Days whose hours were typed in the usage grid. */
  days: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        hours: z.number().min(0).max(24),
        overtime_hours: z.number().min(0).max(24).nullable().optional(),
      })
    )
    .max(3660)
    .optional(),
});

export const pmtuBaselineSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  created_at: z.string(),
  kind: z
    .enum(["manual", "contract_programme", "eot"])
    .nullable()
    .optional(),
  /** Project baseline number and what was kept besides dates (1.38); absent before. */
  slot: z.number().int().min(0).max(10).nullable().optional(),
  costs: z
    .object({
      total: z.number().finite(),
      undated: z.number().finite(),
      uncoded: z.number().finite(),
      by_cost_code: z.record(z.string(), z.number().finite()),
      by_day: z
        .array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), cost: z.number().finite() }))
        .max(40_000),
    })
    .nullable()
    .optional(),
  tasks: z.array(
    z.object({
      id: z.string().min(1),
      start_date: z.string().nullable(),
      end_date: z.string().nullable(),
      duration: z.number().finite().nullable().optional(),
      work: z.number().finite().nullable().optional(),
      cost: z.number().finite().nullable().optional(),
    })
  ),
});

/**
 * A saved Gantt view (1.8.0+). Packages never carry user ids: a private
 * view names its owner, and restore gives it back to the person with that
 * name in the target organisation (or skips it). Settings are read
 * forgivingly on restore (parseViewSettings).
 */
export const pmtuViewSchema = z.object({
  name: z.string().trim().min(1).max(80),
  shared: z.boolean(),
  owner_name: z.string().max(200).nullable().optional(),
  settings: z.record(z.string(), z.unknown()),
});

/**
 * Task comments (1.11.0+). Authors travel by name, never by user id, and
 * mentions are plain "@Name" text. `parent_id` points at another comment in
 * the same package (one level deep); `pinned_at` marks a key decision.
 */
export const pmtuCommentSchema = z.object({
  id: z.string().min(1),
  task_id: z.string().min(1),
  author_name: z.string().max(200),
  body: z.string().min(1).max(8000),
  created_at: z.string().min(1).max(64),
  parent_id: z.string().nullable().optional(),
  pinned_at: z.string().max(64).nullable().optional(),
  pinned_by_name: z.string().max(200).nullable().optional(),
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Every value of a string union, from a record keyed by it (so none is missed). */
function enumOf<T extends string>(all: Record<T, unknown>) {
  return z.enum(Object.keys(all) as [T, ...T[]]);
}

const EPISODE_SOURCE: Record<EpisodeSource, true> = {
  health: true,
  status: true,
  late_delivery: true,
  input_request: true,
  backfill: true,
};

/**
 * Status pulses (1.11.0+): On track / At risk / Blocked and a short summary.
 * An entry on an At risk / Blocked episode (1.46.0+) names it by its id in
 * the package's `riskEpisodes`; absent on other pulses and older packages.
 */
export const pmtuStatusUpdateSchema = z.object({
  id: z.string().min(1),
  task_id: z.string().min(1),
  pulse: z.enum(TASK_PULSES),
  summary: z
    .string()
    .max(2000)
    .transform((v) => v.slice(0, PULSE_SUMMARY_MAX)),
  author_name: z.string().max(200),
  created_at: z.string().min(1).max(64),
  episode_id: z.string().min(1).max(100).nullable().optional(),
  target_date: isoDay.nullable().optional(),
  entry_kind: enumOf(ENTRY_KIND_LABEL).nullable().optional(),
});

/**
 * At risk / Blocked episodes (1.46.0+): one stretch a task was at risk or
 * blocked. People travel by name, never by user id; `task_id` points at a
 * task in the package, and its entries are the status pulses carrying its
 * `id` as `episode_id`.
 */
export const pmtuRiskEpisodeSchema = z.object({
  id: z.string().min(1).max(100),
  task_id: z.string().min(1),
  level: z.enum(EPISODE_LEVELS),
  since: isoDay,
  target: isoDay.nullable().optional(),
  target_moves: z.number().int().min(0).max(10_000).optional().default(0),
  source: enumOf(EPISODE_SOURCE),
  prior_status: z.enum(TASK_STATUSES).nullable().optional(),
  opened_by_name: z.string().max(200).nullable().optional(),
  opened_at: z.string().min(1).max(64),
  closed_on: isoDay.nullable().optional(),
  closed_at: z.string().max(64).nullable().optional(),
  closed_by_name: z.string().max(200).nullable().optional(),
  close_reason: enumOf(CLOSE_REASON_LABEL).nullable().optional(),
  /** Reminder bookkeeping, so a restore does not repeat reminders already sent. */
  heads_up_on: isoDay.nullable().optional(),
  reminded_on: isoDay.nullable().optional(),
  reminder_count: z.number().int().min(0).max(10_000).optional().default(0),
});

/** Input requests (1.12.0+): who asked whom by name, the question and its state. */
export const pmtuInputRequestSchema = z.object({
  id: z.string().min(1),
  task_id: z.string().min(1),
  from_name: z.string().max(200),
  to_name: z.string().max(200),
  question: z
    .string()
    .min(1)
    .max(4000)
    .transform((v) => v.slice(0, QUESTION_MAX)),
  deadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/)
    .transform((v) => v.slice(0, 10))
    .nullable()
    .optional(),
  blocking: z.boolean().optional().default(false),
  status: z.enum(INPUT_REQUEST_STATUSES),
  answer: z
    .string()
    .max(8000)
    .transform((v) => v.slice(0, ANSWER_MAX))
    .nullable()
    .optional(),
  created_at: z.string().min(1).max(64),
  answered_at: z.string().max(64).nullable().optional(),
  acknowledged_at: z.string().max(64).nullable().optional(),
  cancelled_at: z.string().max(64).nullable().optional(),
  cancelled_by_name: z.string().max(200).nullable().optional(),
});

/**
 * Handover notes (1.13.0+). People travel by name, mentions as plain
 * "@Name" text; `task_id` points at a task in the same package.
 */
export const pmtuHandoverNoteSchema = z.object({
  id: z.string().min(1),
  body: z
    .string()
    .min(1)
    .max(4000)
    .transform((v) => v.slice(0, HANDOVER_BODY_MAX)),
  task_id: z.string().min(1).nullable().optional(),
  author_name: z.string().max(200),
  created_at: z.string().min(1).max(64),
  done_at: z.string().max(64).nullable().optional(),
  done_by_name: z.string().max(200).nullable().optional(),
  archived_at: z.string().max(64).nullable().optional(),
  archived_by_name: z.string().max(200).nullable().optional(),
});

export const pmtuHandoverSchema = z.object({
  notes: z.array(pmtuHandoverNoteSchema).max(5_000).default([]),
});

export const pmtuActivitySchema = z.object({
  comments: z.array(pmtuCommentSchema).max(20_000).default([]),
  statusUpdates: z.array(pmtuStatusUpdateSchema).max(20_000).default([]),
  /** 1.12.0+; packages from 1.11.0 have none. */
  inputRequests: z.array(pmtuInputRequestSchema).max(20_000).default([]),
  /** At risk / Blocked episodes (1.46.0+); older packages have none. */
  riskEpisodes: z.array(pmtuRiskEpisodeSchema).max(20_000).default([]),
});

/**
 * Meeting notes (1.14.0+). People travel by name; mentions are plain
 * "@Name" text; task links in the body and `tasks` point at task ids in
 * this package and are re-pointed on restore.
 */
export const pmtuMeetingNoteSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  meeting_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  attendee_names: z.array(z.string().max(200)).max(60).default([]),
  body: z.string().max(100_000),
  created_by_name: z.string().max(200).nullable().optional(),
  created_at: z.string().min(1).max(64),
  updated_at: z.string().min(1).max(64),
  tasks: z
    .array(
      z.object({
        task_id: z.string().min(1),
        line_text: z.string().max(1000),
        created_by_name: z.string().max(200).nullable().optional(),
        created_at: z.string().min(1).max(64),
      })
    )
    .max(2000)
    .default([]),
});

export const pmtuMeetingNotesSchema = z.array(pmtuMeetingNoteSchema).max(5000);

export const pmtuFilesIndexSchema = z.object({
  included: z.literal(false),
  mode: z.literal("schedule-only"),
  objects: z.array(z.unknown()).max(0).default([]),
  note: z.string().optional(),
});

export const pmtuTasksArraySchema = z.array(pmtuTaskSchema).max(2000);
export const pmtuCalendarsArraySchema = z.array(pmtuCalendarSchema).max(200);
export const pmtuResourcesArraySchema = z.array(pmtuResourceSchema).max(2000);
export const pmtuAssignmentsArraySchema = z
  .array(pmtuAssignmentSchema)
  .max(10_000);
export const pmtuBaselinesArraySchema = z.array(pmtuBaselineSchema).max(50);
export const pmtuViewsArraySchema = z.array(pmtuViewSchema).max(1000);
