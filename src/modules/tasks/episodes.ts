/**
 * At risk / Blocked episodes (1.46.0): one stretch of time a task is at
 * risk or blocked, from "since" until it is back on track, with a target
 * "back on track by" date and a dated history of notes. Pure types and
 * rules only, so the task panel, the report, the reminder job and unit
 * tests share them without a database.
 *
 * Lifecycle
 * ---------
 *   (none) ──At risk / Blocked + note + since + target──▶ open
 *   open ──note───────────────▶ open   (entry "note")
 *   open ──At risk ⇄ Blocked──▶ open   (entry "level"; Blocked sets the
 *                                       task's status to Blocked, At risk
 *                                       puts the status back)
 *   open ──new target + reason▶ open   (entry "target"; reminders restart)
 *   open ──On track + note────▶ closed (entry "close"; status back)
 *   open ──Done / Cancelled / N/A, or Blocked status left elsewhere──▶ closed
 *
 * "Blocked" is one thing (owner's decision, 2026-12-07): the task's status
 * is Blocked exactly while a Blocked episode is open. Setting Blocked on
 * the board or in the table opens an episode without a note or target;
 * the task panel then asks for both. Entries are status pulses
 * (task_status_updates) carrying `episode_id`, so the activity timeline,
 * the Gantt's at-risk reason and older reports keep working.
 */
import type { TaskStatus, TaskStatusUpdate } from "@/modules/tasks/store";

export const EPISODE_LEVELS = ["at_risk", "blocked"] as const;
export type EpisodeLevel = (typeof EPISODE_LEVELS)[number];

export const EPISODE_LEVEL_LABEL: Record<EpisodeLevel, string> = {
  at_risk: "At risk",
  blocked: "Blocked",
};

/** What opened it. */
export type EpisodeSource =
  | "health" // the task panel's Health choice (note, since and target given)
  | "status" // Blocked set as the status on the board, table or Gantt
  | "late_delivery" // a delivery on a linked PO marked late
  | "input_request" // Request input with "this blocks the task"
  | "backfill"; // a task already flagged when 1.46.0 arrived

export type EpisodeCloseReason =
  | "on_track" // someone chose On track, with a note
  | "status" // the status left Blocked some other way (board, table)
  | "done"
  | "cancelled"
  | "na"
  | "deleted";

export const CLOSE_REASON_LABEL: Record<EpisodeCloseReason, string> = {
  on_track: "back on track",
  status: "status changed",
  done: "task done",
  cancelled: "task cancelled",
  na: "task marked N/A",
  deleted: "task deleted",
};

export type TaskRiskEpisode = {
  id: string;
  org_id: string;
  project_id: string;
  task_id: string;
  /** Current level (the latest one once closed). */
  level: EpisodeLevel;
  /** YYYY-MM-DD (Trinidad and Tobago day) it started. */
  since: string;
  /** YYYY-MM-DD the task should be back on track by; null = not set yet. */
  target: string | null;
  /** How many times the target was moved after it was first set. */
  target_moves: number;
  source: EpisodeSource;
  /** The status before Blocked replaced it, to put back afterwards. */
  prior_status: TaskStatus | null;
  opened_by: string | null;
  opened_by_name: string | null;
  opened_at: string;
  /** YYYY-MM-DD it ended; null while open. */
  closed_on: string | null;
  closed_at: string | null;
  closed_by: string | null;
  closed_by_name: string | null;
  close_reason: EpisodeCloseReason | null;
  /** Day the assignee was told the target is tomorrow. */
  heads_up_on: string | null;
  /** Day of the last reminder to the project team. */
  reminded_on: string | null;
  reminder_count: number;
};

/** What an entry (a pulse carrying episode_id) did. */
export type EpisodeEntryKind = "open" | "note" | "level" | "target" | "close";

export const ENTRY_KIND_LABEL: Record<EpisodeEntryKind, string> = {
  open: "Started",
  note: "Note",
  level: "Changed",
  target: "Date moved",
  close: "Back on track",
};

/** Longest note on an episode entry (and any status pulse). */
export const EPISODE_NOTE_MAX = 1000;

/** Team reminders repeat this many days after the last one (weekly). */
export const REMINDER_REPEAT_DAYS = 7;

const DAY_MS = 86_400_000;

export function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

export function addDays(iso: string, days: number): string {
  return new Date((dayNumber(iso) + days) * DAY_MS).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(v: unknown): v is string {
  return typeof v === "string" && ISO_DAY.test(v) && !Number.isNaN(Date.parse(v));
}

/** Calendar date of an instant in America/Port_of_Spain (YYYY-MM-DD). */
export function astDay(at: string | Date): string {
  const d = typeof at === "string" ? new Date(at) : at;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Why the dates of a new episode (or a moved target) are not acceptable,
 * or null. `since` may be earlier than today, never later; the target is
 * today or later and not before `since`.
 */
export function episodeDatesProblem(input: {
  since?: string | null;
  target: string | null | undefined;
  today: string;
  /** Opening needs a target (owner's decision); a moved target too. */
  requireTarget?: boolean;
}): string | null {
  const { since, target, today } = input;
  if (since != null) {
    if (!isIsoDay(since)) return "Pick the day it started.";
    if (since > today) return "The start can't be in the future.";
  }
  if (target == null || target === "") {
    return input.requireTarget === false ? null : "Pick a back-on-track date.";
  }
  if (!isIsoDay(target)) return "Pick a back-on-track date.";
  if (target < today) return "The back-on-track date can't be in the past.";
  if (since && target < since) return "The back-on-track date can't be before the start.";
  return null;
}

/** Shown in a report period [from, to]: started by its end, not over before its start. */
export function episodeOverlaps(
  ep: Pick<TaskRiskEpisode, "since" | "closed_on">,
  from: string,
  to: string
): boolean {
  return ep.since <= to && (ep.closed_on == null || ep.closed_on >= from);
}

/** Days past the target on `day` (0 when not past, or no target). */
export function daysPastTarget(target: string | null, day: string): number {
  if (!target) return 0;
  return Math.max(0, daysBetween(target, day));
}

/**
 * What the daily reminder job owes this episode on `today`:
 * - "heads_up": the target is tomorrow; tell the assignee once.
 * - "overdue": the target has passed; tell the whole team, then again
 *   every REMINDER_REPEAT_DAYS days until it closes or the date moves.
 */
export function reminderDue(
  ep: Pick<
    TaskRiskEpisode,
    "closed_on" | "target" | "heads_up_on" | "reminded_on"
  >,
  today: string
): "heads_up" | "overdue" | null {
  if (ep.closed_on != null || !ep.target) return null;
  if (today > ep.target) {
    if (!ep.reminded_on || ep.reminded_on < ep.target) return "overdue";
    return daysBetween(ep.reminded_on, today) >= REMINDER_REPEAT_DAYS ? "overdue" : null;
  }
  // A moved target clears heads_up_on, so the new eve gets its own heads-up.
  if (daysBetween(today, ep.target) === 1 && ep.heads_up_on !== today) return "heads_up";
  return null;
}

/** Entries of one episode, oldest first (same moment: written first first). */
export function episodeEntries(
  updates: readonly TaskStatusUpdate[],
  episodeId: string
): TaskStatusUpdate[] {
  return updates
    .map((u, i) => ({ u, i }))
    .filter(({ u }) => u.episode_id === episodeId)
    .sort((a, b) => a.u.created_at.localeCompare(b.u.created_at) || a.i - b.i)
    .map(({ u }) => u);
}

export type EpisodeSnapEntry = {
  /** YYYY-MM-DD (Trinidad and Tobago day). */
  date: string;
  kind: EpisodeEntryKind;
  level: EpisodeLevel | null;
  by: string | null;
  note: string;
  /** The target this entry set or kept. */
  target: string | null;
};

/** One episode as a report period saw it (frozen in the report snapshot). */
export type EpisodeSnap = {
  episodeId: string;
  taskId: string;
  title: string;
  wbs: string | null;
  assignee: string | null;
  /** Level at the end of the period (or on the report date, if earlier). */
  level: EpisodeLevel;
  since: string;
  target: string | null;
  /** Target moves up to the end of the period. */
  targetMoves: number;
  /** Open at the end of the period. */
  open: boolean;
  closedOn: string | null;
  closeReason: EpisodeCloseReason | null;
  /** Days past the target at the end of the period (open episodes). */
  daysPast: number;
  /** The note it started with. */
  openingNote: string | null;
  /** Entries dated inside the period, oldest first. */
  entries: EpisodeSnapEntry[];
};

function entryKind(u: TaskStatusUpdate): EpisodeEntryKind {
  return u.entry_kind ?? (u.pulse === "on_track" ? "close" : "note");
}

/**
 * The episode as of the end of `period` (or `asOf`, when the report was
 * made before the period ended). Null when it does not overlap the period.
 * Entries are pulses carrying the episode's id; `plain` turns stored
 * mention markup into plain text.
 */
export function snapEpisode(input: {
  episode: TaskRiskEpisode;
  entries: readonly TaskStatusUpdate[];
  task: { id: string; title: string; wbs_code?: string | null; assignee_name?: string | null };
  period: { from: string; to: string };
  asOf: string;
  plain?: (s: string) => string;
}): EpisodeSnap | null {
  const { episode: ep, period } = input;
  const end = input.asOf < period.to ? input.asOf : period.to;
  if (!episodeOverlaps(ep, period.from, end)) return null;
  const plain = input.plain ?? ((s: string) => s);
  const all = input.entries
    .map((u) => ({ u, day: astDay(u.created_at) }))
    .sort((a, b) => a.u.created_at.localeCompare(b.u.created_at));
  const upToEnd = all.filter((x) => x.day <= end);

  let level: EpisodeLevel = ep.level;
  let target: string | null = ep.target;
  let moves = 0;
  if (upToEnd.length) {
    let seenTarget = false;
    let lastTarget: string | null = null;
    for (const { u } of upToEnd) {
      if (u.pulse === "at_risk" || u.pulse === "blocked") level = u.pulse;
      const t = u.target_date ?? null;
      if (t) {
        if (seenTarget && t !== lastTarget) moves += 1;
        seenTarget = true;
        lastTarget = t;
      }
    }
    target = lastTarget;
    // Entries after the period: the level and target they replaced held then.
  } else if (all.length) {
    // Started (backdated "since") before its first entry was written.
    const first = all[0]!.u;
    if (first.pulse === "at_risk" || first.pulse === "blocked") level = first.pulse;
    target = first.target_date ?? ep.target;
  }
  const closedInTime = ep.closed_on != null && ep.closed_on <= end;
  const opening = all.find((x) => entryKind(x.u) === "open")?.u ?? null;
  const entries: EpisodeSnapEntry[] = all
    .filter((x) => x.day >= period.from && x.day <= end)
    .map(({ u, day }) => ({
      date: day,
      kind: entryKind(u),
      level: u.pulse === "at_risk" || u.pulse === "blocked" ? u.pulse : null,
      by: u.author_name || null,
      note: plain(u.summary).trim(),
      target: u.target_date ?? null,
    }));
  return {
    episodeId: ep.id,
    taskId: input.task.id,
    title: input.task.title,
    wbs: input.task.wbs_code ?? null,
    assignee: input.task.assignee_name ?? null,
    level,
    since: ep.since,
    target,
    targetMoves: moves,
    open: !closedInTime,
    closedOn: closedInTime ? ep.closed_on : null,
    closeReason: closedInTime ? ep.close_reason : null,
    daysPast: closedInTime ? 0 : daysPastTarget(target, end),
    openingNote: opening ? plain(opening.summary).trim() || null : null,
    entries,
  };
}

/** Open first (most days past target first), then by start date. */
export function compareEpisodeSnaps(a: EpisodeSnap, b: EpisodeSnap): number {
  if (a.open !== b.open) return a.open ? -1 : 1;
  return (
    b.daysPast - a.daysPast ||
    a.since.localeCompare(b.since) ||
    a.title.localeCompare(b.title)
  );
}

/**
 * The status a task goes back to when Blocked ends: what it was before,
 * unless that was Blocked too (or finished), then In progress.
 */
export function statusAfterBlocked(prior: TaskStatus | null | undefined): TaskStatus {
  if (!prior || prior === "blocked" || prior === "done" || prior === "cancelled" || prior === "na") {
    return "in_progress";
  }
  return prior;
}

/** A one-line description of where the episode stands, for the panel. */
export function episodeHeadline(
  ep: Pick<TaskRiskEpisode, "level" | "since" | "target" | "closed_on">,
  today: string,
  fmt: (iso: string) => string = (s) => s
): { title: string; due: string | null; late: boolean } {
  const title = `${EPISODE_LEVEL_LABEL[ep.level]} since ${fmt(ep.since)}`;
  if (!ep.target) return { title, due: "No back-on-track date yet", late: false };
  const past = daysPastTarget(ep.target, today);
  if (past > 0) {
    return {
      title,
      due: `Back on track by ${fmt(ep.target)} · ${past} day${past === 1 ? "" : "s"} past`,
      late: true,
    };
  }
  const left = daysBetween(today, ep.target);
  return {
    title,
    due: `Back on track by ${fmt(ep.target)}${left === 0 ? " · today" : left === 1 ? " · tomorrow" : ""}`,
    late: false,
  };
}
