/**
 * Microsoft Project XML `<TimephasedData>` on assignments, both ways. Pure.
 *
 * Reading: each record is a range (Start–Finish) with the work done in it
 * (`<Value>`, the total for the range). Its hours go evenly on the working
 * days the range covers. A Finish at or before the Start's time of day on a
 * later date ends the range the day before (MS Project writes one day as
 * 08:00 → 08:00 the next day).
 *
 * Writing: one record per day with hours, 08:00 → 17:00 that day.
 *
 * Split tasks (lib/schedule/segments.ts): Microsoft Project shows a split as
 * a stretch inside the task where no assignment has any work. Reading, such
 * stretches (working days with no hours on any assignment, with work on both
 * sides) become pauses (`piecesFromTimephased`). Writing, each pause goes out
 * as one zero-work record (`timephasedXml` with `pauses`).
 */
import { addDaysIso, roundHours } from "@/lib/schedule/timephased";

/** `<TimephasedData><Type>`: planned work still to do, and work done. */
export const MSP_TIMEPHASED_REMAINING_WORK = 1;
export const MSP_TIMEPHASED_ACTUAL_WORK = 2;

export type MspTimephasedRange = {
  type: number;
  /** As written in the file (YYYY-MM-DDTHH:MM:SS). */
  start: string;
  finish: string;
  hours: number;
};

function datePart(v: string) {
  return v.slice(0, 10);
}

function timePart(v: string) {
  const m = /T(\d{2}:\d{2}(?::\d{2})?)/.exec(v);
  return m ? m[1]!.padEnd(8, ":00").slice(0, 8) : "00:00:00";
}

/** The calendar days a range's work falls on (first and last inclusive). */
export function rangeDays(range: Pick<MspTimephasedRange, "start" | "finish">): string[] {
  const from = datePart(range.start);
  let to = datePart(range.finish || range.start);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) to = from;
  if (to > from && timePart(range.finish) <= timePart(range.start)) to = addDaysIso(to, -1);
  const out: string[] = [];
  for (let d = from, guard = 0; d <= to && guard < 3660; d = addDaysIso(d, 1), guard++) out.push(d);
  return out;
}

/**
 * Planned work by day from the ranges of the given types (remaining plus
 * actual by default). A range's hours go evenly on its working days, or on
 * all its days when none of them is a working day.
 */
export function rangesToDays(
  ranges: readonly MspTimephasedRange[],
  works: (date: string) => boolean,
  types: readonly number[] = [MSP_TIMEPHASED_REMAINING_WORK, MSP_TIMEPHASED_ACTUAL_WORK]
): { date: string; hours: number }[] {
  const byDate = new Map<string, number>();
  for (const r of ranges) {
    if (!types.includes(r.type) || !(r.hours > 0)) continue;
    const span = rangeDays(r);
    if (!span.length) continue;
    const working = span.filter((d) => works(d));
    const on = working.length ? working : span;
    const each = r.hours / on.length;
    let left = r.hours;
    on.forEach((d, i) => {
      const h = i === on.length - 1 ? left : roundHours(each);
      left -= h;
      byDate.set(d, (byDate.get(d) ?? 0) + h);
    });
  }
  return [...byDate.entries()]
    .map(([date, hours]) => ({ date, hours: roundHours(hours) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Total hours of the ranges of the given types. */
export function rangesTotal(
  ranges: readonly MspTimephasedRange[],
  types: readonly number[] = [MSP_TIMEPHASED_REMAINING_WORK, MSP_TIMEPHASED_ACTUAL_WORK]
): number {
  return roundHours(ranges.reduce((s, r) => s + (types.includes(r.type) && r.hours > 0 ? r.hours : 0), 0));
}

/**
 * Whether the day-by-day hours add up to the assignment's work, so they
 * describe the whole assignment and can be read as its shape.
 */
export function timephasedMatchesWork(total: number, workHours: number | null | undefined): boolean {
  if (workHours == null || !Number.isFinite(workHours) || workHours <= 0) return false;
  return Math.abs(total - workHours) <= Math.max(0.05, workHours * 0.005);
}

/**
 * `<TimephasedData>` records for an assignment's hours by day (planned work,
 * Type 1). Days with no hours are left out. `pauses` (a split task's gaps,
 * first and last calendar day) each go out as one zero-work record, so
 * Microsoft Project shows the split.
 */
export function timephasedXml(
  assignmentUid: number,
  days: readonly { date: string; hours: number }[],
  workTag: (hours: number) => string,
  indent = "        ",
  pauses: readonly { start: string; finish: string }[] = []
): string {
  const records = [
    ...days
      .filter((d) => d.hours > 0.004)
      .map((d) => ({ start: d.date, finish: d.date, hours: d.hours })),
    ...pauses
      .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.start) && p.finish >= p.start)
      .map((p) => ({ start: p.start, finish: p.finish, hours: 0 })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  return records
    .map(
      (d) => `${indent}<TimephasedData>
${indent}  <Type>${MSP_TIMEPHASED_REMAINING_WORK}</Type>
${indent}  <UID>${assignmentUid}</UID>
${indent}  <Start>${d.start}T08:00:00</Start>
${indent}  <Finish>${d.finish}T17:00:00</Finish>
${indent}  <Unit>2</Unit>
${indent}  <Value>${workTag(d.hours)}</Value>
${indent}</TimephasedData>`
    )
    .join("\n");
}

/**
 * A split task's pauses as calendar-day ranges (first and last day of each
 * gap between pieces), for `timephasedXml`.
 */
export function pauseRanges(
  pieces: readonly { start: string; finish: string }[] | null | undefined
): { start: string; finish: string }[] {
  const out: { start: string; finish: string }[] = [];
  const list = pieces ?? [];
  for (let i = 1; i < list.length; i++) {
    const start = addDaysIso(list[i - 1]!.finish.slice(0, 10), 1);
    const finish = addDaysIso(list[i]!.start.slice(0, 10), -1);
    if (finish >= start) out.push({ start, finish });
  }
  return out;
}

/**
 * A task's pieces from its assignments' hours by day.
 *
 * A pause is a run of the task's working days, inside its dates, where
 * every assignment could have worked (its own working day) but none has any
 * hours, with hours on both sides. Hours missing at the start or end are a
 * late start or early finish of an assignment, not a split.
 *
 * Returns [] when the task is in one piece. `assignments` must be every
 * assignment with work on the task, each with its hours by day; callers skip
 * tasks where any assignment's hours are unknown.
 */
export function piecesFromTimephased(
  task: { start: string; finish: string | null },
  taskWorks: (date: string) => boolean,
  assignments: readonly {
    works: (date: string) => boolean;
    days: readonly { date: string; hours: number }[];
  }[]
): { start: string; finish: string }[] {
  const from = task.start.slice(0, 10);
  const to = (task.finish ?? task.start).slice(0, 10);
  if (!assignments.length || !(to > from)) return [];
  const hoursOn = assignments.map((a) => {
    const m = new Map<string, number>();
    for (const d of a.days) m.set(d.date.slice(0, 10), (m.get(d.date.slice(0, 10)) ?? 0) + d.hours);
    return m;
  });
  const days: { date: string; worked: boolean; idle: boolean }[] = [];
  for (let d = from, guard = 0; d <= to && guard < 3660; d = addDaysIso(d, 1), guard++) {
    if (!taskWorks(d)) continue;
    const worked = hoursOn.some((m) => (m.get(d) ?? 0) > 0.004);
    // A pause day: no hours anywhere, and every assignment was free to work.
    const idle = !worked && assignments.every((a) => a.works(d));
    days.push({ date: d, worked, idle });
  }
  const first = days.findIndex((d) => d.worked);
  let last = -1;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i]!.worked) {
      last = i;
      break;
    }
  }
  if (first < 0 || last <= first) return [];
  const pieces: { start: string; finish: string }[] = [];
  let pieceStart: string | null = days[0]!.date;
  let prev = days[0]!.date;
  for (let i = 0; i < days.length; i++) {
    const d = days[i]!;
    const pause = i > first && i < last && d.idle;
    if (pause) {
      if (pieceStart) pieces.push({ start: pieceStart, finish: prev });
      pieceStart = null;
    } else {
      pieceStart ??= d.date;
      prev = d.date;
    }
  }
  if (pieceStart) pieces.push({ start: pieceStart, finish: prev });
  return pieces.length >= 2 ? pieces : [];
}
