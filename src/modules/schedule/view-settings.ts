/**
 * Gantt view settings: what a saved view (schedule_views.settings) and the
 * per-browser default (localStorage `pm-tu:gantt-prefs:*`) remember.
 *
 * Pure and shared by the Gantt, the print route, the server actions and the
 * .pmtu backup, so a view saved in one place reads the same everywhere.
 * Parsing is forgiving field by field: a bad or unknown value falls back to
 * its default instead of throwing the whole view away.
 */
import { z } from "zod";

import type { QuickFilter } from "@/modules/schedule/gantt-filters";
import type { GanttZoom, Span } from "@/modules/schedule/gantt-model";

/** Optional table columns, in the order the Gantt draws them. Task is always shown. */
export const GANTT_COLUMNS = [
  "status",
  "progress",
  "priority",
  "assignee",
  "start",
  "finish",
  "deadline",
  "duration",
] as const;
export type GanttColumn = (typeof GANTT_COLUMNS)[number];

/**
 * Columns a fresh Gantt shows: every column except Deadline (1.15), which
 * people turn on. Views saved before it existed list their own columns, so
 * they keep looking the same.
 */
export const DEFAULT_GANTT_COLUMNS: readonly GanttColumn[] = GANTT_COLUMNS.filter(
  (c) => c !== "deadline"
);

export const GANTT_COLUMN_LABEL: Record<GanttColumn, string> = {
  status: "Status",
  progress: "% complete",
  priority: "Priority",
  assignee: "Who",
  start: "Start",
  finish: "Finish",
  deadline: "Deadline",
  duration: "Duration",
};

/** On-screen grid widths (px), matching the Gantt's original fixed layout. */
const COLUMN_PX: Record<GanttColumn, number> = {
  status: 88,
  progress: 100,
  priority: 44,
  assignee: 34,
  start: 70,
  finish: 70,
  deadline: 70,
  duration: 44,
};
const TASK_MIN_PX = 200;
/** Room the task column keeps above its floor (all columns = the old 740px). */
const TABLE_SLACK_PX = 90;

const ZOOM_KEYS = ["day", "week", "month", "quarter"] as const;
const CHIP_FILTERS = [
  "overdue",
  "active",
  "at_risk",
  "blocked",
  "critical",
  "mine",
  "next2w",
  "missed_deadline",
] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type GanttDateWindow = { from: string | null; to: string | null };

/** Which links the Gantt draws: every link (resting, faint) or only the selected chain. */
export const GANTT_LINK_MODES = ["all", "selected"] as const;
export type GanttLinkMode = (typeof GANTT_LINK_MODES)[number];

export type GanttViewSettings = {
  /** Quick filter (chip or `res:<resource id>`); null shows every task. */
  filter: QuickFilter | null;
  /** Lookahead = the next 21 days from today; full = the whole programme. */
  horizon: "full" | "lookahead";
  zoom: GanttZoom;
  /** Visible optional columns, always in {@link GANTT_COLUMNS} order. */
  columns: GanttColumn[];
  /** Fixed date window; either end null = follow the programme. */
  window: GanttDateWindow;
  baseline: boolean;
  critical: boolean;
  deps: boolean;
  /** With deps on: all links, or only the selected / hovered task's chain. */
  links: GanttLinkMode;
  /** Resource load strip under the chart. */
  load: boolean;
};

export const DEFAULT_VIEW_SETTINGS: GanttViewSettings = Object.freeze({
  filter: null,
  horizon: "full",
  zoom: "week",
  columns: [...DEFAULT_GANTT_COLUMNS],
  window: { from: null, to: null },
  baseline: true,
  critical: true,
  deps: true,
  links: "all",
  load: true,
}) as GanttViewSettings;

export function defaultViewSettings(): GanttViewSettings {
  return {
    ...DEFAULT_VIEW_SETTINGS,
    columns: [...DEFAULT_VIEW_SETTINGS.columns],
    window: { ...DEFAULT_VIEW_SETTINGS.window },
  };
}

function isRealIsoDate(v: string) {
  if (!ISO_DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const isoDate = z.string().refine(isRealIsoDate, "Use a YYYY-MM-DD date.");

const filterSchema = z.union([
  z.enum(CHIP_FILTERS),
  z
    .string()
    .regex(/^res:[A-Za-z0-9_-]{1,80}$/)
    .transform((v) => v as `res:${string}`),
]);

/** Strict shape the server accepts when saving (after {@link parseViewSettings}). */
export const viewSettingsSchema = z
  .object({
    filter: filterSchema.nullable(),
    horizon: z.enum(["full", "lookahead"]),
    zoom: z.enum(ZOOM_KEYS),
    columns: z.array(z.enum(GANTT_COLUMNS)).max(GANTT_COLUMNS.length),
    window: z
      .object({ from: isoDate.nullable(), to: isoDate.nullable() })
      .refine((w) => !w.from || !w.to || w.from <= w.to, {
        message: "The window must end on or after it starts.",
      }),
    baseline: z.boolean(),
    critical: z.boolean(),
    deps: z.boolean(),
    links: z.enum(GANTT_LINK_MODES),
    load: z.boolean(),
  })
  .strict();

function pick<T>(schema: z.ZodType<T>, value: unknown, fallback: T): T {
  const r = schema.safeParse(value);
  return r.success ? r.data : fallback;
}

/** Visible columns in canonical order, without repeats or unknown keys. */
export function normalizeColumns(raw: unknown): GanttColumn[] {
  if (!Array.isArray(raw)) return [...DEFAULT_GANTT_COLUMNS];
  const want = new Set(raw.filter((c): c is GanttColumn => GANTT_COLUMNS.includes(c)));
  return GANTT_COLUMNS.filter((c) => want.has(c));
}

function normalizeWindow(raw: unknown): GanttDateWindow {
  if (!raw || typeof raw !== "object") return { from: null, to: null };
  const w = raw as Record<string, unknown>;
  const from = typeof w.from === "string" && isRealIsoDate(w.from) ? w.from : null;
  const to = typeof w.to === "string" && isRealIsoDate(w.to) ? w.to : null;
  // Ends the wrong way round: swap rather than lose the window.
  if (from && to && from > to) return { from: to, to: from };
  return { from, to };
}

/**
 * Read settings from anything (a saved view, an old localStorage blob, a
 * .pmtu file). Unknown keys are dropped; each bad field gets its default.
 */
export function parseViewSettings(raw: unknown): GanttViewSettings {
  const d = defaultViewSettings();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return d;
  const r = raw as Record<string, unknown>;
  return {
    filter: pick(filterSchema.nullable(), r.filter ?? null, d.filter),
    horizon: pick(z.enum(["full", "lookahead"]), r.horizon, d.horizon),
    zoom: pick(z.enum(ZOOM_KEYS), r.zoom, d.zoom),
    columns: "columns" in r ? normalizeColumns(r.columns) : d.columns,
    window: normalizeWindow(r.window),
    baseline: pick(z.boolean(), r.baseline, d.baseline),
    critical: pick(z.boolean(), r.critical, d.critical),
    deps: pick(z.boolean(), r.deps, d.deps),
    links: pick(z.enum(GANTT_LINK_MODES), r.links, d.links),
    load: pick(z.boolean(), r.load, d.load),
  };
}

/** Same view? (Used to mark the picked view "changed" in the menu.) */
export function sameViewSettings(a: GanttViewSettings, b: GanttViewSettings) {
  return JSON.stringify(parseViewSettings(a)) === JSON.stringify(parseViewSettings(b));
}

/**
 * Settings to store with a view. A resource filter is tied to this
 * project's resources; `mine` follows whoever opens the view.
 */
export function settingsForSave(s: unknown): GanttViewSettings {
  const parsed = parseViewSettings(s);
  return viewSettingsSchema.parse(parsed);
}

/** CSS grid template + min width for the Gantt table with these columns. */
export function tableColumnsLayout(columns: readonly GanttColumn[]) {
  const shown = normalizeColumns(columns);
  const fixed = shown.map((c) => COLUMN_PX[c]);
  const template = [`minmax(${TASK_MIN_PX}px,1fr)`, ...fixed.map((w) => `${w}px`)].join(" ");
  const minWidth = TASK_MIN_PX + TABLE_SLACK_PX + fixed.reduce((a, w) => a + w, 0);
  return { columns: shown, template, minWidth };
}

/**
 * The timeline span to draw: the programme's own span, clipped to the
 * view's window (each end on its own). A window that misses the programme
 * still shows the window, so an empty month prints as an empty month.
 */
export function windowedRange(auto: Span, window: GanttDateWindow, isoToDay: (iso: string) => number): Span {
  const start = window.from ? isoToDay(window.from) : auto.start;
  const end = window.to ? isoToDay(window.to) : auto.end;
  if (end < start) return { start, end: start };
  return { start, end };
}

/** Short label for the toolbar's date window button. */
export function windowLabel(window: GanttDateWindow, format: (iso: string) => string) {
  if (!window.from && !window.to) return "All dates";
  if (window.from && window.to) return `${format(window.from)} – ${format(window.to)}`;
  if (window.from) return `From ${format(window.from)}`;
  return `Until ${format(window.to!)}`;
}

/**
 * Re-point a saved resource filter at a restored project's resources (or
 * drop it when that resource did not come across).
 */
export function remapResourceFilter(
  s: GanttViewSettings,
  map: ReadonlyMap<string, string>
): GanttViewSettings {
  if (!s.filter?.startsWith("res:")) return s;
  const next = map.get(s.filter.slice(4));
  return { ...s, filter: next ? (`res:${next}` as QuickFilter) : null };
}
