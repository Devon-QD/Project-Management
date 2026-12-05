import { z } from "zod";

import {
  MAX_DURATION_DAYS,
  MAX_INTERVAL,
  MAX_OCCURRENCES,
  type KeepReason,
  type RecurrencePattern,
} from "@/lib/schedule/recurrence";

/**
 * Shapes shared by the recurrence editor (client) and its server actions
 * (release E). The engine itself is lib/schedule/recurrence.ts.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-05");

export const recurrencePatternSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly"]),
  interval: z.number().int().min(1).max(MAX_INTERVAL),
  workdaysOnly: z.boolean().optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  monthly: z
    .discriminatedUnion("mode", [
      z.object({ mode: z.literal("day"), day: z.number().int().min(1).max(31) }),
      z.object({
        mode: z.literal("nth"),
        nth: z.union([
          z.literal(1),
          z.literal(2),
          z.literal(3),
          z.literal(4),
          z.literal(5),
          z.literal(-1),
        ]),
        weekday: z.number().int().min(0).max(6),
      }),
    ])
    .optional(),
  start: isoDate,
  end: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("count"), count: z.number().int().min(1).max(MAX_OCCURRENCES) }),
    z.object({ kind: z.literal("until"), date: isoDate }),
  ]),
  durationDays: z.number().int().min(1).max(MAX_DURATION_DAYS),
  nonWorking: z.enum(["next", "skip"]),
}) satisfies z.ZodType<RecurrencePattern>;

export const RECURRENCE_TITLE_MAX = 180;

/** One occurrence as the editor lists it. */
export type PreviewOccurrence = {
  id?: string;
  title: string;
  start: string | null;
  finish?: string | null;
  /** "Moved to Fri: Corpus Christi". */
  note?: string | null;
  /** Kept occurrences: why (words). */
  reason?: string;
  reasonKey?: KeepReason;
};

export type RecurrencePreview = {
  /** "Adds 3, removes 2, keeps 6 (started)". */
  summary: string;
  /** "Every week on Mon and Thu, 10 times". */
  pattern: string;
  adds: PreviewOccurrence[];
  removes: PreviewOccurrence[];
  /** Kept as they are (started, finished, past, commented, linked). */
  keeps: PreviewOccurrence[];
  /** Kept because the new pattern still wants them (may be renumbered). */
  unchanged: number;
  /** "Thu 4 Jun 2026 → Moved to Fri: Corpus Christi". */
  moves: string[];
  /** "Skipped Fri 25 Dec 2026: Christmas Day". */
  skipped: string[];
  truncated: boolean;
  span: { start: string; finish: string } | null;
  counts: { adds: number; removes: number; keeps: number };
};

/** What the drawer needs to show and edit a series. */
export type RecurrenceView = {
  id: string;
  version: number;
  summaryTaskId: string;
  title: string;
  pattern: RecurrencePattern;
  patternText: string;
  resourceIds: string[];
  occurrences: {
    id: string;
    title: string;
    index: number | null;
    start: string | null;
    finish: string | null;
    status: string;
    progress: number;
  }[];
};

export type RecurrenceEditorData = {
  /** The series this task heads or belongs to; null = not recurring. */
  recurrence: RecurrenceView | null;
  /** This task's own number when it is an occurrence. */
  occurrenceIndex: number | null;
  resources: { id: string; name: string; type: "work" | "material" | "cost" }[];
  canEdit: boolean;
  /** YYYY-MM-DD (Port of Spain): occurrences before it are never changed. */
  today: string;
  /** The project calendar's name, for "on the … calendar". */
  calendarName: string | null;
};

/** A sensible first pattern: weekly on today's weekday, 10 times. */
export function defaultPattern(today: string): RecurrencePattern {
  const wd = new Date(`${today}T12:00:00Z`).getUTCDay();
  return {
    frequency: "weekly",
    interval: 1,
    weekdays: [wd === 0 || wd === 6 ? 1 : wd],
    start: today,
    end: { kind: "count", count: 10 },
    durationDays: 1,
    nonWorking: "next",
  };
}
