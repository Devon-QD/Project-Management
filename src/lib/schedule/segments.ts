/**
 * Split tasks: a task's work in pieces, with pauses between them.
 *
 * Pure (no I/O, no stores), so the Gantt can preview a drag and the server
 * saves the same answer. Rows live in `task_segments`; a task with no rows
 * (or one piece) is not split.
 *
 * ## The model (Microsoft Project's)
 *
 * - The task row keeps its overall start and finish: the first piece's start
 *   and the last piece's finish. CPM uses that span, so links behave as in
 *   Project.
 * - Duration means working days of work: the working days inside the
 *   pieces. No hours fall in a pause (`spreadAssignment` works only inside
 *   the pieces).
 * - Every pause can say why ("Rain", "Crane crew on 'Pour slab L2'"); the
 *   reason sits on the piece after the pause.
 * - When the task moves (a knock-on shift, levelling, a what-if), all its
 *   pieces move together and keep their pauses, counted in working days.
 *
 * All day maths runs on a "does the task work on this day" test (its
 * calendar, see `segmentDayTest`). Pieces always start and finish on
 * working days.
 */
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

export const SEGMENT_SOURCES = ["manual", "leveling"] as const;
export type SegmentSource = (typeof SEGMENT_SOURCES)[number];

/** Most pieces a task may have (keeps rows and the Gantt sane). */
export const MAX_SEGMENTS = 50;
/** Longest pause one edit may add, in working days (about two years). */
export const MAX_PAUSE_DAYS = 500;

export type TaskSegment = {
  /** YYYY-MM-DD, a working day. */
  start: string;
  /** YYYY-MM-DD inclusive, a working day. */
  finish: string;
  /** Why the task paused before this piece. Null on the first piece. */
  reason?: string | null;
  /** Who made the pause before this piece. */
  source?: SegmentSource | null;
};

export type SegmentGap = {
  /** The pause comes before piece `index` (1 = between the first two). */
  index: number;
  /** First and last calendar day of the pause. */
  start: string;
  finish: string;
  /** First and last working day of the pause (what people call the pause). */
  first: string;
  last: string;
  /** Working days the task is paused. */
  days: number;
  reason: string | null;
  source: SegmentSource | null;
};

export type SegmentResult = {
  /** The pieces; empty when the task is (now) in one piece. */
  segments: TaskSegment[];
  /** The task's overall dates: first start, last finish. */
  start: string;
  finish: string;
};

export type SegmentError = { error: string };

const DAY_MS = 86_400_000;
const GUARD = 3660;

function validIso(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && Number.isFinite(Date.parse(`${v.slice(0, 10)}T00:00:00Z`));
}

const day = (iso: string) => iso.slice(0, 10);

export function addDays(iso: string, n: number): string {
  const d = new Date(`${day(iso)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function calendarDaysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${day(b)}T00:00:00Z`) - Date.parse(`${day(a)}T00:00:00Z`)) / DAY_MS);
}

/**
 * The working-day test segments use: the calendar's working days. A
 * calendar with no working day at all reads as every day working (as
 * `finishFromDuration` and levelling fall back to).
 */
export function segmentDayTest(cal?: WorkCalendar | null): (iso: string) => boolean {
  const none =
    cal != null &&
    cal.weekdays.length === 7 &&
    cal.weekdays.every((w) => !w) &&
    !cal.exceptions.some((e) => e.working);
  if (none) return () => true;
  return (iso) => isWorkingDay(iso, cal);
}

type Works = (iso: string) => boolean;

/** First working day on or after `iso` (itself when nothing works within ten years). */
export function nextWorking(iso: string, works: Works): string {
  let cur = day(iso);
  for (let g = 0; g < GUARD; g++, cur = addDays(cur, 1)) if (works(cur)) return cur;
  return day(iso);
}

/** Last working day on or before `iso`. */
export function prevWorking(iso: string, works: Works): string {
  let cur = day(iso);
  for (let g = 0; g < GUARD; g++, cur = addDays(cur, -1)) if (works(cur)) return cur;
  return day(iso);
}

/** Working days in [a, b], both included (0 when b is before a). */
export function countWork(a: string, b: string, works: Works): number {
  if (day(b) < day(a)) return 0;
  let n = 0;
  let cur = day(a);
  for (let g = 0; cur <= day(b) && g < GUARD; g++, cur = addDays(cur, 1)) if (works(cur)) n += 1;
  return n;
}

/**
 * Signed working days from `a` to `b`: working days in [a, b) when b is
 * later, minus those in [b, a) when it is earlier. A day off counts as the
 * next working day, so moving Fri → Sat is one working day, like Fri → Mon.
 */
export function workBetween(a: string, b: string, works: Works): number {
  const from = nextWorking(a, works);
  const to = nextWorking(b, works);
  if (to === from) return 0;
  return to > from ? countWork(from, addDays(to, -1), works) : -countWork(to, addDays(from, -1), works);
}

/** The working day `k` working days after working day `iso` (before, when k < 0). */
export function addWork(iso: string, k: number, works: Works): string {
  let cur = nextWorking(iso, works);
  const step = k >= 0 ? 1 : -1;
  let left = Math.abs(Math.trunc(k));
  for (let g = 0; left > 0 && g < GUARD * 2; g++) {
    cur = addDays(cur, step);
    if (works(cur)) left -= 1;
  }
  return cur;
}

function cleanReason(r: unknown): string | null {
  if (typeof r !== "string") return null;
  const t = r.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 300) : null;
}

function cleanSource(s: unknown): SegmentSource | null {
  return (SEGMENT_SOURCES as readonly unknown[]).includes(s) ? (s as SegmentSource) : null;
}

/**
 * Tidy pieces: valid dates, trimmed to working days, oldest first, pieces
 * that overlap or touch (no working day between them) joined, pieces with
 * no working day dropped. Fewer than two pieces left = not split: [].
 * A joined piece keeps the earlier piece's reason.
 */
export function normalizeSegments(segs: readonly TaskSegment[] | null | undefined, works: Works): TaskSegment[] {
  const out = mergePieces(segs, works);
  if (out.length < 2) return [];
  out[0] = { ...out[0]!, reason: null, source: null };
  return out.slice(0, MAX_SEGMENTS);
}

/** `normalizeSegments` without the "fewer than two = not split" rule. */
function mergePieces(segs: readonly TaskSegment[] | null | undefined, works: Works): TaskSegment[] {
  const list: TaskSegment[] = [];
  for (const s of segs ?? []) {
    if (!validIso(s?.start) || !validIso(s?.finish)) continue;
    const a = day(s.start) <= day(s.finish) ? day(s.start) : day(s.finish);
    const b = day(s.start) <= day(s.finish) ? day(s.finish) : day(s.start);
    const start = nextWorking(a, works);
    const finish = prevWorking(b, works);
    if (finish < start || !works(start)) continue;
    list.push({ start, finish, reason: cleanReason(s.reason), source: cleanSource(s.source) });
  }
  list.sort((x, y) => x.start.localeCompare(y.start) || x.finish.localeCompare(y.finish));
  const out: TaskSegment[] = [];
  for (const s of list) {
    const last = out[out.length - 1];
    // Touching: no working day between the last piece and this one.
    if (last && (s.start <= last.finish || nextWorking(addDays(last.finish, 1), works) >= s.start)) {
      if (s.finish > last.finish) last.finish = s.finish;
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

export function isSplit(segs: readonly TaskSegment[] | null | undefined): boolean {
  return (segs?.length ?? 0) >= 2;
}

/** The task's pieces: its segments when split, else one piece on its dates. */
export function piecesOf(
  task: { start: string | null; finish: string | null },
  segs: readonly TaskSegment[] | null | undefined,
  works: Works
): TaskSegment[] {
  const norm = normalizeSegments(segs, works);
  if (norm.length) return norm;
  if (!validIso(task.start)) return [];
  const start = day(task.start);
  const finish = validIso(task.finish) && day(task.finish) >= start ? day(task.finish) : start;
  return [{ start, finish, reason: null, source: null }];
}

/** First start and last finish. */
export function segmentSpan(segs: readonly TaskSegment[]): { start: string; finish: string } | null {
  if (!segs.length) return null;
  return { start: segs[0]!.start, finish: segs[segs.length - 1]!.finish };
}

/** Working days of work: the working days inside the pieces (the task's duration). */
export function segmentWorkDays(segs: readonly TaskSegment[], works: Works): number {
  return segs.reduce((n, s) => n + countWork(s.start, s.finish, works), 0);
}

/** The pauses between pieces, with their working days and reasons. */
export function segmentGaps(segs: readonly TaskSegment[], works: Works): SegmentGap[] {
  const out: SegmentGap[] = [];
  for (let i = 1; i < segs.length; i++) {
    const start = addDays(segs[i - 1]!.finish, 1);
    const finish = addDays(segs[i]!.start, -1);
    out.push({
      index: i,
      start,
      finish,
      first: nextWorking(start, works) <= finish ? nextWorking(start, works) : start,
      last: prevWorking(finish, works) >= start ? prevWorking(finish, works) : finish,
      days: countWork(start, finish, works),
      reason: segs[i]!.reason ?? null,
      source: segs[i]!.source ?? null,
    });
  }
  return out;
}

function result(pieces: TaskSegment[], works: Works): SegmentResult {
  const merged = mergePieces(pieces, works);
  const span = segmentSpan(merged.length ? merged : pieces)!;
  return { segments: normalizeSegments(merged, works), start: span.start, finish: span.finish };
}

function shiftPiece(p: TaskSegment, k: number, works: Works): TaskSegment {
  if (!k) return { ...p };
  return { ...p, start: addWork(p.start, k, works), finish: addWork(p.finish, k, works) };
}

/** Every piece `k` working days later (earlier when negative); pauses keep their working days. */
export function shiftSegments(segs: readonly TaskSegment[], k: number, works: Works): TaskSegment[] {
  return segs.map((p) => shiftPiece(p, k, works));
}

/**
 * Pause the task from `from` for `days` working days: the work from that
 * day on moves `days` working days later, so the finish moves too. `from`
 * on the first day of a later piece widens the pause before it.
 */
export function addPause(
  task: { start: string | null; finish: string | null },
  segs: readonly TaskSegment[] | null | undefined,
  input: { from: string; days: number; reason?: string | null; source?: SegmentSource | null },
  works: Works
): SegmentResult | SegmentError {
  const pieces = piecesOf(task, segs, works);
  if (!pieces.length) return { error: "Give the task dates before splitting it." };
  if (!validIso(input.from)) return { error: "Pick the day the pause starts." };
  const days = Math.trunc(Number(input.days));
  if (!Number.isFinite(days) || days < 1) return { error: "A pause is at least 1 working day." };
  if (days > MAX_PAUSE_DAYS) return { error: `A pause can be at most ${MAX_PAUSE_DAYS} working days.` };
  const from = nextWorking(input.from, works);
  const reason = cleanReason(input.reason);
  const source = cleanSource(input.source) ?? "manual";
  if (from <= pieces[0]!.start) {
    return { error: "Pick a day after the task starts. To start later, move the task instead." };
  }
  const i = pieces.findIndex((p) => from >= p.start && from <= p.finish);
  if (i < 0) {
    if (from > pieces[pieces.length - 1]!.finish) return { error: "That day is after the task finishes." };
    // In a pause already: widen it (the next piece starts later).
    const next = pieces.findIndex((p) => p.start > from);
    return widen(pieces, next, days, reason, source, works);
  }
  if (from === pieces[i]!.start) return widen(pieces, i, days, reason, source, works);
  if (pieces.length >= MAX_SEGMENTS) return { error: `A task can have at most ${MAX_SEGMENTS} pieces.` };
  const p = pieces[i]!;
  const before: TaskSegment = { ...p, finish: prevWorking(addDays(from, -1), works) };
  const after: TaskSegment = { start: from, finish: p.finish, reason, source };
  const out = [
    ...pieces.slice(0, i),
    before,
    ...shiftSegments([after, ...pieces.slice(i + 1)], days, works),
  ];
  return result(out, works);
}

function widen(
  pieces: TaskSegment[],
  index: number,
  days: number,
  reason: string | null,
  source: SegmentSource,
  works: Works
): SegmentResult {
  const moved = shiftSegments(pieces.slice(index), days, works);
  moved[0] = { ...moved[0]!, reason: reason ?? moved[0]!.reason ?? null, source };
  return result([...pieces.slice(0, index), ...moved], works);
}

/**
 * Join piece `index` to the one before it: the pause goes, and that piece
 * and every later one move earlier by the pause's working days, so the
 * work is the same and the task finishes sooner.
 */
export function joinPieces(
  segs: readonly TaskSegment[] | null | undefined,
  index: number,
  works: Works
): SegmentResult | SegmentError {
  const pieces = normalizeSegments(segs, works);
  if (!pieces.length) return { error: "The task is not split." };
  if (!(index >= 1 && index < pieces.length)) return { error: "Pick a pause to remove." };
  const gap = countWork(addDays(pieces[index - 1]!.finish, 1), addDays(pieces[index]!.start, -1), works);
  const moved = shiftSegments(pieces.slice(index), -gap, works);
  return result([...pieces.slice(0, index), ...moved], works);
}

/**
 * Drag piece `index` (1 or later) `days` working days: it and the pieces
 * after it move, widening (or narrowing) the pause before it. Dragged back
 * against the piece before, the two join. The first piece moves the whole
 * task, which is a date change, not this.
 */
export function movePiece(
  segs: readonly TaskSegment[] | null | undefined,
  index: number,
  days: number,
  works: Works
): SegmentResult | SegmentError {
  const pieces = normalizeSegments(segs, works);
  if (!pieces.length) return { error: "The task is not split." };
  if (!(index >= 1 && index < pieces.length)) return { error: "Drag a later piece of the task." };
  const k = Math.trunc(days);
  if (!Number.isFinite(k)) return { error: "Drag a whole number of days." };
  if (k > MAX_PAUSE_DAYS) return { error: `A pause can be at most ${MAX_PAUSE_DAYS} working days.` };
  const gap = countWork(addDays(pieces[index - 1]!.finish, 1), addDays(pieces[index]!.start, -1), works);
  // Never past the piece before: at most closing the pause.
  const step = Math.max(k, -gap);
  const moved = shiftSegments(pieces.slice(index), step, works);
  return result([...pieces.slice(0, index), ...moved], works);
}

/**
 * Fit a split task's pieces to new dates.
 *
 * - **Moved** (same calendar-day span, or the same working-day shift at
 *   both ends): every piece moves by the start's shift in working days and
 *   keeps its pauses. The finish that comes out can differ from the one
 *   asked for when the move crosses a different number of days off; the
 *   pieces win, so callers store the returned dates.
 * - **Finish changed only**: the last piece grows or shrinks; pieces that
 *   now start after the finish go.
 * - **Start changed only**: the first piece grows or shrinks; pieces that
 *   now finish before the start go.
 * - **Both changed otherwise**: the pieces move with the start, then the
 *   last piece is fitted to the finish.
 */
export function fitSegmentsToDates(
  segs: readonly TaskSegment[] | null | undefined,
  from: { start: string | null; finish: string | null },
  to: { start: string | null; finish: string | null },
  works: Works
): SegmentResult | null {
  const pieces = normalizeSegments(segs, works);
  if (!pieces.length || !validIso(to.start)) return null;
  const oldStart = validIso(from.start) ? day(from.start) : pieces[0]!.start;
  const oldFinish = validIso(from.finish) ? day(from.finish) : pieces[pieces.length - 1]!.finish;
  const newStart = day(to.start);
  const newFinish = validIso(to.finish) && day(to.finish) >= newStart ? day(to.finish) : newStart;
  const startShift = workBetween(oldStart, newStart, works);
  const finishShift = workBetween(oldFinish, newFinish, works);
  const sameSpan = calendarDaysBetween(oldStart, oldFinish) === calendarDaysBetween(newStart, newFinish);

  if (newStart !== oldStart && (sameSpan || startShift === finishShift)) {
    return result(shiftSegments(pieces, startShift, works), works);
  }
  if (newStart === oldStart && newFinish === oldFinish) return result(pieces, works);

  let list = newStart === oldStart ? pieces.map((p) => ({ ...p })) : null;
  if (newFinish === oldFinish && newStart !== oldStart) {
    // Start edge only.
    const s = nextWorking(newStart, works);
    const kept = pieces.filter((p) => p.finish >= s).map((p) => ({ ...p }));
    if (!kept.length) return result([{ start: s, finish: prevWorking(newFinish, works) < s ? s : prevWorking(newFinish, works) }], works);
    kept[0] = { ...kept[0]!, start: s, reason: null, source: null };
    return result(kept, works);
  }
  list ??= shiftSegments(pieces, startShift, works);
  // Finish edge.
  const f = prevWorking(newFinish, works);
  const kept = list.filter((p) => p.start <= f);
  if (!kept.length) {
    const s = list[0]!.start;
    return result([{ start: s, finish: f < s ? s : f }], works);
  }
  kept[kept.length - 1] = { ...kept[kept.length - 1]!, finish: f < kept[kept.length - 1]!.start ? kept[kept.length - 1]!.start : f };
  return result(kept, works);
}

/**
 * The finish of a split task with `days` working days of work from its
 * start: counted inside the pieces; past the last piece it grows.
 */
export function finishForWorkDays(segs: readonly TaskSegment[], days: number, works: Works): string | null {
  if (!segs.length) return null;
  let left = Math.max(1, Math.ceil(days - 1e-6));
  for (const p of segs) {
    let cur = p.start;
    for (let g = 0; cur <= p.finish && g < GUARD; g++, cur = addDays(cur, 1)) {
      if (!works(cur)) continue;
      left -= 1;
      if (left === 0) return cur;
    }
  }
  return addWork(segs[segs.length - 1]!.finish, left, works);
}

/**
 * The pieces of a task whose finish moved later (hours typed past it, a
 * contour that needs more days): the last piece grows to the new finish.
 */
export function extendSegmentsTo(segs: readonly TaskSegment[] | null | undefined, finish: string | null): TaskSegment[] | null {
  if (!segs?.length) return null;
  if (!finish || !validIso(finish)) return [...segs];
  const last = segs[segs.length - 1]!;
  if (day(finish) <= last.finish) return [...segs];
  return [...segs.slice(0, -1), { ...last, finish: day(finish) }];
}

/**
 * "Reschedule remaining work": for a task behind schedule, the work not
 * done by the status date moves to start the next working day after it.
 * The done part stays where it was, so the task splits there (Microsoft
 * Project's "reschedule uncompleted work to start after the status date").
 * Later pauses keep their working days. Nothing done yet: the whole task
 * moves.
 */
export function rescheduleRemaining(
  input: {
    start: string | null;
    finish: string | null;
    segments?: readonly TaskSegment[] | null;
    /** 0–100. */
    progress: number;
    /** YYYY-MM-DD: work up to and including this day is in the past. */
    statusDate: string;
    reason?: string | null;
  },
  works: Works
): SegmentResult | SegmentError {
  const pieces = piecesOf(input, input.segments, works);
  if (!pieces.length) return { error: "Give the task dates first." };
  if (!validIso(input.statusDate)) return { error: "There is no status date." };
  const progress = Math.min(100, Math.max(0, Number(input.progress) || 0));
  if (progress >= 100) return { error: "The task is finished." };
  const status = day(input.statusDate);
  if (pieces[0]!.start > status) return { error: "The task has not started yet, so it is not behind." };
  const total = segmentWorkDays(pieces, works);
  const done = Math.min(total, Math.round((total * progress) / 100));
  // Working days the plan had done by the status date.
  let due = 0;
  for (const p of pieces) {
    if (p.start > status) break;
    due += countWork(p.start, p.finish < status ? p.finish : status, works);
  }
  if (done >= due) return { error: "The task is on track: nothing to reschedule." };

  // Split the pieces after `done` working days.
  const donePieces: TaskSegment[] = [];
  const rest: TaskSegment[] = [];
  let left = done;
  for (const p of pieces) {
    if (left <= 0) {
      rest.push({ ...p });
      continue;
    }
    const n = countWork(p.start, p.finish, works);
    if (n <= left) {
      donePieces.push({ ...p });
      left -= n;
      continue;
    }
    const lastDone = addWork(p.start, left - 1, works);
    donePieces.push({ ...p, finish: lastDone });
    rest.push({ start: nextWorking(addDays(lastDone, 1), works), finish: p.finish, reason: null, source: null });
    left = 0;
  }
  const resume = nextWorking(addDays(status, 1), works);
  const k = workBetween(rest[0]!.start, resume, works);
  const moved = shiftSegments(rest, Math.max(0, k), works);
  moved[0] = {
    ...moved[0]!,
    reason: cleanReason(input.reason) ?? `Remaining work rescheduled after the status date (${dayLabel(status)})`,
    source: "manual",
  };
  return result([...donePieces, ...moved], works);
}

// ------------------------------------------------------------------ words

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "8 Feb 2027" (no locale or time zone involved). */
export function dayLabel(iso: string): string {
  const [y, m, d] = day(iso).split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** "12–14 Jan", "30 Jan – 2 Feb", "12 Jan"; the year only when the days span two years. */
export function rangeLabel(a: string, b: string): string {
  const [ya, ma, da] = day(a).split("-").map(Number);
  const [yb, mb, db] = day(b).split("-").map(Number);
  const mon = (m: number | undefined) => MONTHS[(m ?? 1) - 1];
  if (day(a) === day(b)) return `${da} ${mon(ma)}`;
  if (ya !== yb) return `${da} ${mon(ma)} ${ya} – ${db} ${mon(mb)} ${yb}`;
  if (ma === mb) return `${da}–${db} ${mon(ma)}`;
  return `${da} ${mon(ma)} – ${db} ${mon(mb)}`;
}

/** "Paused 12–14 Jan: Rain" — the words a pause shows on hover (its working days). */
export function pauseLabel(
  gap: Pick<SegmentGap, "start" | "finish" | "reason"> & Partial<Pick<SegmentGap, "first" | "last">>
): string {
  const when = `Paused ${rangeLabel(gap.first ?? gap.start, gap.last ?? gap.finish)}`;
  return gap.reason ? `${when}: ${gap.reason}` : when;
}

/** Same pieces (dates and reasons)? */
export function sameSegments(a: readonly TaskSegment[], b: readonly TaskSegment[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (x, i) =>
      x.start === b[i]!.start &&
      x.finish === b[i]!.finish &&
      (x.reason ?? null) === (b[i]!.reason ?? null) &&
      (x.source ?? null) === (b[i]!.source ?? null)
  );
}
