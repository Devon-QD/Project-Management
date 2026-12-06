/**
 * Elapsed time (1.36), as Microsoft Project's "ed" and "eh": time that runs
 * round the clock, every day, whatever the calendars say. Concrete cures
 * for 7 elapsed days over a weekend; paint dries for 12 elapsed hours
 * overnight.
 *
 * - **Elapsed durations**: the task runs on the project's Elapsed calendar
 *   (every day, 00:00–24:00), so every engine, the Gantt and the reports
 *   count its days as calendar days with nothing else to change.
 * - **Elapsed lags**: the engines see a link with an elapsed lag as two
 *   links and a hidden step between them on that calendar. A Monday–Friday
 *   pour that finishes on Friday with a +3ed lag lets its successor start
 *   once Monday has passed: Tuesday on a Monday–Friday calendar, as in
 *   Project. Leads (−2ed) work the same way, the step ending where the
 *   predecessor does. Results never show the hidden steps.
 *
 * Pure (no I/O, no stores).
 */
import type { CpmLink, CpmTask } from "@/lib/schedule/cpm";
import type { TimedWorkCalendar } from "@/lib/schedule/working-time";

/** Every day, round the clock. */
export const ELAPSED_CALENDAR: TimedWorkCalendar = {
  weekdays: [true, true, true, true, true, true, true],
  exceptions: [],
  times: [0, 1, 2, 3, 4, 5, 6].map(() => [{ from: "00:00", to: "24:00" }]),
  hoursPerDay: 24,
};

/** The name the project's Elapsed calendar is made with. */
export const ELAPSED_CALENDAR_NAME = "Elapsed (every day, 24 hours)";

/** The Elapsed calendar row the app makes (1.36); never a project's own calendar. */
export function isElapsedCalendarRow(c: { name?: string | null; hours_per_day?: number | null }): boolean {
  return c.name === ELAPSED_CALENDAR_NAME && (c.hours_per_day == null || c.hours_per_day === 24);
}

/**
 * A project's own calendar: the one marked as such, else its first calendar
 * that is not the Elapsed one. A project whose only calendar is the Elapsed
 * one keeps the standard week.
 */
export function projectCalendarOf<T extends { is_project_calendar?: boolean | null; name?: string | null; hours_per_day?: number | null }>(
  list: readonly T[]
): T | null {
  return list.find((c) => c.is_project_calendar) ?? list.find((c) => !isElapsedCalendarRow(c)) ?? null;
}

/** Hidden lag steps carry ids no task can have. */
const STEP_PREFIX = "\u0000elapsed:";

export function isElapsedStep(id: string): boolean {
  return id.startsWith(STEP_PREFIX);
}

type LinkType = "FS" | "SS" | "FF" | "SF";

/**
 * The two links a link with an elapsed lag becomes: predecessor → step and
 * step → successor. A lag waits from the predecessor's date to the step's
 * finish; a lead ends the step at the predecessor's date and the successor
 * waits from the step's start.
 */
export function stepLinks(type: LinkType, lead: boolean): { toStep: LinkType; fromStep: LinkType } {
  const fromFinish = type === "FS" || type === "FF";
  const toStart = type === "FS" || type === "SS";
  if (!lead) return { toStep: fromFinish ? "FS" : "SS", fromStep: toStart ? "FS" : "FF" };
  return { toStep: fromFinish ? "FF" : "SF", fromStep: toStart ? "SS" : "SF" };
}

function typeOf(t: string | null | undefined): LinkType {
  return t === "SS" || t === "FF" || t === "SF" ? t : "FS";
}

function elapsedOf(l: CpmLink): number {
  return typeof l.elapsed === "number" && Number.isFinite(l.elapsed) ? l.elapsed : 0;
}

/** "+3ed", "−12eh" for a reason or a hint. */
export function elapsedLagText(days: number, hours?: number | null): string {
  const h = typeof hours === "number" && Number.isFinite(hours) ? hours : days * 24;
  const sign = h < 0 ? "−" : "+";
  const abs = Math.abs(h);
  if (Math.abs(abs / 24 - Math.round(abs / 24)) < 1e-9) return `${sign}${Math.round(abs / 24)}ed`;
  return `${sign}${Math.round(abs * 100) / 100}eh`;
}

function minutesOf(t: string | null | undefined, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}

/**
 * An elapsed task's length in clock hours: from its start (00:00 without a
 * time) to its finish (the end of the day without a time).
 */
export function elapsedHoursOf(t: {
  start_date?: string | null;
  end_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
}): number | null {
  if (!t.start_date || !t.end_date) return null;
  const s = Date.parse(`${t.start_date.slice(0, 10)}T00:00:00Z`) + minutesOf(t.start_time, 0) * 60_000;
  const e = Date.parse(`${t.end_date.slice(0, 10)}T00:00:00Z`) + minutesOf(t.end_time, 1440) * 60_000;
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(0, (e - s) / 3_600_000);
}

/** "5ed" for whole days, "36eh" otherwise: what the Duration cell shows. */
export function formatElapsedDuration(hours: number): string {
  const days = hours / 24;
  if (Math.abs(days - Math.round(days)) < 1e-6) return `${Math.round(days)}ed`;
  return `${Math.round(hours * 100) / 100}eh`;
}

// ------------------------------------------------------------------ CPM

/**
 * CPM rows with each elapsed lag turned into a hidden step on the Elapsed
 * calendar. The same list back when no link has one. Steps come after the
 * tasks, so results read off the input rows never include them.
 */
export function expandElapsedCpm(tasks: readonly CpmTask[]): readonly CpmTask[] {
  if (!tasks.some((t) => t.links?.some((l) => elapsedOf(l) !== 0))) return tasks;
  const out: CpmTask[] = [];
  const steps: CpmTask[] = [];
  for (const t of tasks) {
    if (!t.links?.some((l) => elapsedOf(l) !== 0)) {
      out.push(t);
      continue;
    }
    const links: CpmLink[] = [];
    t.links.forEach((l, k) => {
      const e = elapsedOf(l);
      if (!e) {
        links.push(l);
        return;
      }
      const id = `${STEP_PREFIX}${t.id}:${k}`;
      const { toStep, fromStep } = stepLinks(typeOf(l.type), e < 0);
      steps.push({
        id,
        duration_days: Math.abs(e),
        calendar: ELAPSED_CALENDAR,
        hoursPerDay: 24,
        links: [{ id: l.id, type: toStep, lag: 0 }],
      });
      links.push({ id, type: fromStep, lag: 0 });
    });
    out.push({ ...t, links });
  }
  return [...out, ...steps];
}

// ------------------------------------------------------------ automatic

/** What automatic scheduling needs to place a hidden step. */
export type ElapsedAutoTask = {
  id: string;
  title: string;
  parent_id?: string | null;
  start: string | null;
  finish: string | null;
  schedule_mode?: string | null;
  calendar?: unknown;
  links?: CpmLink[];
  start_time?: string | null;
  end_time?: string | null;
  hoursPerDay?: number | null;
  status?: string | null;
  progress?: number | null;
};

const DAY_MS = 86_400_000;

function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function hm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes - h * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** A step's stored span: whole days, or (a part day) times on it. */
function stepSpan(from: string, days: number): Pick<ElapsedAutoTask, "start" | "finish" | "start_time" | "end_time"> {
  const minutes = Math.round(Math.abs(days) * 1440);
  if (minutes % 1440 === 0) {
    const n = Math.max(1, minutes / 1440);
    return { start: from, finish: addDays(from, n - 1), start_time: null, end_time: null };
  }
  const whole = Math.floor(minutes / 1440);
  return { start: from, finish: addDays(from, whole), start_time: "00:00", end_time: hm(minutes - whole * 1440) };
}

export type ElapsedStepInfo = {
  /** The task whose link it is. */
  taskId: string;
  /** The predecessor, the link's type and its elapsed lag in days (− = lead). */
  predId: string;
  type: LinkType;
  days: number;
};

/**
 * Automatic-scheduling rows with each elapsed lag as a hidden step (see the
 * file comment), and what each step stands for. The same rows back, and an
 * empty map, when no link has an elapsed lag.
 */
export function expandElapsedAuto<T extends ElapsedAutoTask>(
  tasks: readonly T[]
): { tasks: readonly T[]; steps: Map<string, ElapsedStepInfo> } {
  const steps = new Map<string, ElapsedStepInfo>();
  if (!tasks.some((t) => t.links?.some((l) => elapsedOf(l) !== 0))) return { tasks, steps };
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: T[] = [];
  const added: T[] = [];
  for (const t of tasks) {
    if (!t.links?.some((l) => elapsedOf(l) !== 0)) {
      out.push(t);
      continue;
    }
    const links: CpmLink[] = [];
    t.links.forEach((l, k) => {
      const e = elapsedOf(l);
      if (!e) {
        links.push(l);
        return;
      }
      const pred = byId.get(l.id);
      // A step is placed by the engine; it starts from any stored date.
      const from = pred?.start ?? t.start;
      if (!pred || !from || !/^\d{4}-\d{2}-\d{2}/.test(from)) {
        links.push({ ...l, elapsed: null });
        return;
      }
      const id = `${STEP_PREFIX}${t.id}:${k}`;
      const type = typeOf(l.type);
      const { toStep, fromStep } = stepLinks(type, e < 0);
      steps.set(id, { taskId: t.id, predId: l.id, type, days: e });
      added.push({
        id,
        title: pred.title,
        parent_id: null,
        ...stepSpan(from.slice(0, 10), e),
        schedule_mode: "auto",
        calendar: ELAPSED_CALENDAR,
        hoursPerDay: 24,
        links: [{ id: l.id, type: toStep, lag: 0 }],
        status: "todo",
        progress: 0,
      } as unknown as T);
      links.push({ id, type: fromStep, lag: 0 });
    });
    out.push({ ...t, links });
  }
  return { tasks: [...out, ...added], steps };
}
