/**
 * Resource load by intervals: the same over-allocation answers as
 * `resourceOverallocation` (overallocation.ts), without building one object
 * per resource per day across the whole project.
 *
 * `resourceOverallocation` spreads every assignment into dated day objects,
 * keys them by "resource:date" and sorts them all. On a 5,000-task, 29-year
 * programme that is over 100,000 cells (18 MB as JSON), most of which the
 * Gantt only folds into weekly peaks. Here:
 *
 * - A plain assignment (flat, no typed hours, no overtime, not split, whole
 *   days) is an interval: its units on every working day from start to
 *   finish. It is added to one resource's day array at a time, by day
 *   number, with the calendar index (working-days.ts) answering "is this a
 *   working day".
 * - Anything else (contours, typed hours, overtime, split tasks, part days,
 *   odd dates) goes through `assignmentLoad`, exactly what the day engine
 *   runs.
 * - Load on a day is summed in assignment order, as the day engine sums it,
 *   so every total is the same number to the last bit.
 *
 * Out of that come the weekly peaks and over-allocated days the heatmap and
 * reports read (`weeks`, `peaks`, `over`, equal to `weeklyLoad`,
 * `resourcePeaks` and `.over` of the day engine), monthly summaries for
 * broad zoom, and full day cells only for a requested date range.
 */
import { unitsByDay } from "@/lib/schedule/availability";
import { contourOf } from "@/lib/schedule/contours";
import { DEFAULT_HOURS_PER_DAY } from "@/lib/schedule/effort";
import {
  assignmentLoad,
  isOverCell,
  mondayOf,
  overtimeCapReason,
  resourceOverallocation,
  resourcePeaks,
  weeklyLoad,
  workingHoursTest,
  type OverallocAssignment,
  type OverallocCalendars,
  type OverallocCell,
  type OverallocResource,
  type OverallocResult,
  type OverallocTask,
  type OvertimeWeek,
  type ResourcePeak,
  type WeekLoad,
} from "@/lib/schedule/overallocation";
import { dayNumberIso, isoDayNumber, workingDayNumberTest, type WorkCalendar } from "@/lib/working-days";

export type LoadInput = {
  tasks: OverallocTask[];
  resources: OverallocResource[];
  assignments: OverallocAssignment[];
  calendars?: OverallocCalendars;
};

/** The worst day of a month on one resource (for broad zoom). */
export type MonthLoad = {
  /** YYYY-MM. */
  month: string;
  peak: number;
  overDays: number;
  /** Days with any load that month. */
  days: number;
};

export type LoadSummary = {
  /** Resource-days with load (the day engine's `cells.length`). */
  cellCount: number;
  /** As `resourcePeaks(resourceOverallocation(...))`. */
  peaks: ResourcePeak[];
  /** As `weeklyLoad(...)`: resource id → its weeks in date order. */
  weeks: Record<string, WeekLoad[]>;
  months: Record<string, MonthLoad[]>;
  /** As `resourceOverallocation(...).over`. */
  over: OverallocCell[];
  resourceTasks: Record<string, string[]>;
  overtimeWeeks?: OvertimeWeek[];
  /** Resource id → name, for resources with load. */
  names: Record<string, string>;
  /** First and last day with load (YYYY-MM-DD), null when none. */
  first: string | null;
  last: string | null;
};

export type LoadResult = {
  summary: LoadSummary;
  /** Day cells inside the requested range, as `resourceOverallocation(...).cells` filtered to it. */
  cells: OverallocCell[] | null;
};

/**
 * The summary as the Gantt receives it (1.48.0): an `OverallocResult` with
 * its overview and no day cells (pack with `packOverallocation`).
 */
export function overviewResult(summary: LoadSummary): OverallocResult {
  return {
    cells: [],
    over: [],
    resourceTasks: summary.resourceTasks,
    ...(summary.overtimeWeeks ? { overtimeWeeks: summary.overtimeWeeks } : {}),
    overview: { cellCount: summary.cellCount, peaks: summary.peaks, weeks: summary.weeks, names: summary.names },
  };
}

/** Longest span the day engine spreads (`spanDays` stops after 3,660 days). */
const SPAN_DAYS = 3660;

function positive(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

type Part = {
  index: number;
  a: OverallocAssignment;
  task: OverallocTask;
  calRes: OverallocResource;
  first: number;
  last: number;
  /** Interval (plain) assignment. */
  works: ((k: number) => boolean) | null;
  units: number;
  /** Hours on each working day of an interval, when they are the same every day. */
  share: number | null;
  /** Day engine output by day number (non-interval parts, or worked out for hours). */
  days: Map<number, { hours: number; overtime: number; units: number }> | null;
};

/** A stored date that is not a real day (2027-02-30): the day engine answers instead. */
class OddDate extends Error {}

function spreadDays(part: Part, calendars: OverallocCalendars | undefined) {
  const out = new Map<number, { hours: number; overtime: number; units: number }>();
  const spread = assignmentLoad(part.a, part.task, part.calRes, calendars);
  for (const day of spread.days) {
    // Days off this resource's calendar are never load (as in the day engine).
    if (day.offCalendar) continue;
    const k = isoDayNumber(day.date);
    if (k == null) throw new OddDate(day.date);
    out.set(k, { hours: day.hours, overtime: day.overtime, units: day.units });
  }
  return out;
}

/** The day test `workingDayTest` gives, by day number. */
function dayNumberWorks(
  task: OverallocTask,
  res: OverallocResource,
  calendars: OverallocCalendars | undefined,
  memo: Map<WorkCalendar | null, (k: number) => boolean>
): (k: number) => boolean {
  const own = (id: string | null | undefined) => (id && calendars ? calendars.byId(id) : null);
  const of = (cal: WorkCalendar | null) => {
    let f = memo.get(cal);
    if (!f) memo.set(cal, (f = workingDayNumberTest(cal)));
    return f;
  };
  const resCal = own(res.calendar_id);
  const taskCal = own(task.calendar_id);
  if (resCal && taskCal) {
    const a = of(resCal);
    const b = of(taskCal);
    return (k) => a(k) && b(k);
  }
  return of(resCal ?? taskCal ?? calendars?.projectDefault(task) ?? null);
}

function isInterval(a: OverallocAssignment, task: OverallocTask, calendars: OverallocCalendars | undefined) {
  if (contourOf(a.contour) !== "flat") return false;
  if (a.days && a.days.length) return false;
  if (positive(a.overtime_hours) > 0) return false;
  if (task.start_time || task.end_time) return false;
  const segments = calendars?.segments?.(task)?.filter((s) => s.start && s.finish) ?? [];
  return segments.length === 0;
}

/**
 * Over-allocation by intervals (see the file comment). `from` / `to`
 * (YYYY-MM-DD) ask for full day cells in that range too.
 */
export function intervalOverallocation(
  input: LoadInput,
  opts?: { from?: string | null; to?: string | null }
): LoadResult {
  try {
    return byIntervals(input, opts);
  } catch (err) {
    if (!(err instanceof OddDate)) throw err;
    return fromDayEngine(input, opts);
  }
}

/** The same summary from the day engine (used only for stored dates that are not real days). */
export function fromDayEngine(input: LoadInput, opts?: { from?: string | null; to?: string | null }): LoadResult {
  const full = resourceOverallocation(input);
  const weeks: Record<string, WeekLoad[]> = {};
  for (const [id, m] of weeklyLoad(full)) weeks[id] = [...m.values()];
  const months: Record<string, MonthLoad[]> = {};
  const names: Record<string, string> = {};
  for (const c of full.cells) {
    names[c.resourceId] = c.resourceName;
    const list = (months[c.resourceId] ??= []);
    const month = c.date.slice(0, 7);
    const load = c.maxUnits > 0 ? c.units / c.maxUnits : c.units;
    const over = isOverCell(c) ? 1 : 0;
    const last = list.at(-1);
    if (last && last.month === month) {
      last.peak = Math.max(last.peak, load);
      last.overDays += over;
      last.days += 1;
    } else list.push({ month, peak: load, overDays: over, days: 1 });
  }
  const dates = full.cells.map((c) => c.date).sort();
  const from = opts?.from?.slice(0, 10) ?? null;
  const to = opts?.to?.slice(0, 10) ?? null;
  return {
    summary: {
      cellCount: full.cells.length,
      peaks: resourcePeaks(full),
      weeks,
      months,
      over: full.over,
      resourceTasks: full.resourceTasks ?? {},
      ...(full.overtimeWeeks ? { overtimeWeeks: full.overtimeWeeks } : {}),
      names,
      first: dates[0] ?? null,
      last: dates.at(-1) ?? null,
    },
    cells:
      from || to ? full.cells.filter((c) => (!from || c.date >= from) && (!to || c.date <= to)) : null,
  };
}

type CellRef = { cell: OverallocCell; index: number; day: number };

/** One resource's share of the result (kept between updates; never changed after it is made). */
type Row = {
  res: OverallocResource;
  firstDay: number;
  lastDay: number;
  firstIndex: number;
  count: number;
  peak: ResourcePeak;
  weeks: WeekLoad[];
  months: MonthLoad[];
  over: CellRef[];
  cells: CellRef[];
  otWeeks: { week: OvertimeWeek; day: number; index: number }[];
};

type Entry = { a: OverallocAssignment; index: number; task: OverallocTask; res: OverallocResource };

type Ctx = {
  calendars: OverallocCalendars | undefined;
  memo: Map<WorkCalendar | null, (k: number) => boolean>;
  rangeFrom: number | null;
  rangeTo: number | null;
  wantCells: boolean;
};

function contextOf(input: LoadInput, opts?: { from?: string | null; to?: string | null }): Ctx {
  const rangeFrom = opts?.from ? isoDayNumber(opts.from.slice(0, 10)) : null;
  const rangeTo = opts?.to ? isoDayNumber(opts.to.slice(0, 10)) : null;
  return { calendars: input.calendars, memo: new Map(), rangeFrom, rangeTo, wantCells: rangeFrom != null || rangeTo != null };
}

/** Assignments that load a work resource on a dated task, by resource, in assignment order. */
function collect(input: LoadInput) {
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const resById = new Map(input.resources.map((r) => [r.id, r]));
  const resourceTasks: Record<string, string[]> = {};
  const byRes = new Map<string, Entry[]>();
  input.assignments.forEach((a, index) => {
    const res = resById.get(a.resource_id);
    if (!res || (res.type && res.type !== "work")) return;
    const task = taskById.get(a.task_id);
    if (!task?.start_date) return;
    const list = (resourceTasks[res.id] ??= []);
    if (!list.includes(task.id)) list.push(task.id);
    const entries = byRes.get(res.id);
    const entry = { a, index, task, res };
    if (entries) entries.push(entry);
    else byRes.set(res.id, [entry]);
  });
  return { resourceTasks, byRes, resById };
}

function partOf(e: Entry, ctx: Ctx): Part {
  const { a, index, task, res } = e;
  const start = task.start_date!.slice(0, 10);
  const finish = (task.end_date ?? task.start_date!).slice(0, 10);
  const s = isoDayNumber(start);
  const f = isoDayNumber(finish);
  const part: Part = {
    index,
    a,
    task,
    calRes: res,
    first: 0,
    last: -1,
    works: null,
    units: Number.isFinite(a.units) ? a.units : 1,
    share: null,
    days: null,
  };
  if (s != null && f != null && isInterval(a, task, ctx.calendars)) {
    part.first = s;
    part.last = Math.min(Math.max(f, s), s + SPAN_DAYS - 1);
    part.works = dayNumberWorks(task, res, ctx.calendars, ctx.memo);
  } else {
    part.days = spreadDays(part, ctx.calendars);
    if (part.days.size) {
      part.first = Math.min(...part.days.keys());
      part.last = Math.max(...part.days.keys());
    }
  }
  return part;
}

/** One resource's load (null when it has none). */
function resourceRow(res: OverallocResource, entries: readonly Entry[], ctx: Ctx): Row | null {
  const calendars = ctx.calendars;
  const parts = entries.map((e) => partOf(e, ctx));
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of parts) {
    if (p.last < p.first) continue;
    lo = Math.min(lo, p.first);
    hi = Math.max(hi, p.last);
  }
  if (!Number.isFinite(lo)) return null;
  const len = hi - lo + 1;
  const units = new Float64Array(len);
  const present = new Uint8Array(len);
  const creator = new Int32Array(len);
  let overtime: Float64Array | null = null;

  for (const p of parts) {
    if (p.works) {
      let n = 0;
      for (let k = p.first; k <= p.last; k++) {
        if (!p.works(k)) continue;
        n += 1;
        const i = k - lo;
        if (present[i]) units[i]! += p.units;
        else {
          present[i] = 1;
          units[i] = p.units;
          creator[i] = p.index;
        }
      }
      // Hours of a plain day when the calendars have no working times
      // (the day engine's flat share); else read from the day engine.
      if (n > 0 && !workingHoursTest(p.task, p.calRes, calendars)) {
        const hpd = positive(calendars?.hoursPerDay?.(p.task) ?? null) || DEFAULT_HOURS_PER_DAY;
        const hasWork = p.a.work_hours != null && Number.isFinite(p.a.work_hours);
        const work = hasWork ? positive(p.a.work_hours) : Math.max(1, n) * hpd * positive(p.a.units);
        p.share = work / n;
      }
    } else if (p.days) {
      for (const [k, d] of p.days) {
        const i = k - lo;
        if (present[i]) units[i]! += d.units;
        else {
          present[i] = 1;
          units[i] = d.units;
          creator[i] = p.index;
        }
        if (d.overtime > 0) {
          overtime ??= new Float64Array(len);
          overtime[i]! += d.overtime;
        }
      }
    }
  }

  // Weekly overtime against the resource's cap (capOvertime).
  const capReason = new Map<number, string>();
  const otWeeks: Row["otWeeks"] = [];
  const cap = res.max_overtime_week;
  if (overtime && cap != null && Number.isFinite(cap) && cap >= 0) {
    const weeks = new Map<string, { days: number[]; hours: number }>();
    for (let i = 0; i < len; i++) {
      if (!present[i] || !(overtime[i]! > 0)) continue;
      const week = mondayIso(lo + i);
      const w = weeks.get(week) ?? { days: [], hours: 0 };
      w.days.push(i);
      w.hours += overtime[i]!;
      weeks.set(week, w);
    }
    for (const [week, w] of weeks) {
      const over = w.hours > cap + 1e-6;
      const reason = overtimeCapReason(cap, w.hours);
      if (over) for (const i of w.days) capReason.set(i, reason);
      otWeeks.push({
        week: { resourceId: res.id, resourceName: res.name, week, hours: w.hours, cap, over, reason },
        day: lo + w.days[0]!,
        index: creator[w.days[0]!]!,
      });
    }
  }

  // Units over time (1.40): the same each day unless the resource has periods.
  const avail = unitsByDay([res], (iso) => isoDayNumber(iso) ?? 0);
  let peak: ResourcePeak | null = null;
  const weeks: WeekLoad[] = [];
  const months: MonthLoad[] = [];
  const over: CellRef[] = [];
  const cells: CellRef[] = [];
  const weekAt = new Map<number, WeekLoad>();
  const monthAt = new Map<string, MonthLoad>();
  const needHours: number[] = [];
  let month = "";
  let monthEnd = -Infinity;
  let firstDay = 0;
  let lastDay = 0;
  let firstIndex = 0;
  let count = 0;
  for (let i = 0; i < len; i++) {
    if (!present[i]) continue;
    const k = lo + i;
    if (!count) {
      firstDay = k;
      firstIndex = creator[i]!;
    }
    count += 1;
    lastDay = k;
    const u = units[i]!;
    const maxUnits = avail.constant ?? avail.at(k);
    const load = maxUnits > 0 ? u / maxUnits : u;
    const capText = capReason.get(i);
    const isOver = u > maxUnits + 1e-9 || Boolean(capText);
    const o = isOver ? 1 : 0;
    // resourcePeaks
    if (!peak) {
      peak = { resourceId: res.id, name: res.name, peak: load, maxUnits, overDays: o, ...(capText ? { overtimeCap: capText } : {}) };
    } else {
      if (load > peak.peak) {
        peak.peak = load;
        peak.maxUnits = maxUnits;
      }
      peak.overDays += o;
      if (capText && !peak.overtimeCap) peak.overtimeCap = capText;
    }
    // weeklyLoad
    const week = mondayOf(k);
    const w = weekAt.get(week);
    if (!w) {
      const nw: WeekLoad = { week, peak: load, overDays: o, units: u, maxUnits, ...(capText ? { overtimeCap: capText } : {}) };
      weekAt.set(week, nw);
      weeks.push(nw);
    } else {
      if (load > w.peak) {
        w.peak = load;
        w.units = u;
        w.maxUnits = maxUnits;
      }
      w.overDays += o;
      if (capText) w.overtimeCap = capText;
    }
    // Months (broad zoom)
    if (k >= monthEnd) {
      const iso = dayNumberIso(k);
      month = iso.slice(0, 7);
      const [y, mo] = [Number(iso.slice(0, 4)), Number(iso.slice(5, 7))];
      monthEnd =
        isoDayNumber(mo === 12 ? `${String(y + 1).padStart(4, "0")}-01-01` : `${iso.slice(0, 4)}-${String(mo + 1).padStart(2, "0")}-01`) ??
        k + 1;
    }
    const m = monthAt.get(month);
    if (!m) {
      const nm: MonthLoad = { month, peak: load, overDays: o, days: 1 };
      monthAt.set(month, nm);
      months.push(nm);
    } else {
      m.peak = Math.max(m.peak, load);
      m.overDays += o;
      m.days += 1;
    }
    const inRange = ctx.wantCells && (ctx.rangeFrom == null || k >= ctx.rangeFrom) && (ctx.rangeTo == null || k <= ctx.rangeTo);
    if (isOver || inRange) {
      const ot = overtime && overtime[i]! > 0 ? overtime[i]! : 0;
      const cell: OverallocCell = {
        resourceId: res.id,
        resourceName: res.name,
        date: dayNumberIso(k),
        units: u,
        maxUnits,
        hours: 0,
        ...(ot > 0 ? { overtime: ot } : {}),
        ...(capText ? { overtimeCap: capText } : {}),
      };
      needHours.push(i);
      if (isOver) over.push({ cell, index: creator[i]!, day: k });
      if (inRange) cells.push({ cell, index: creator[i]!, day: k });
    }
  }
  // Assignments wholly on days off give the resource no load at all.
  if (!peak) return null;

  // Hours on the days that need a full cell, summed in assignment order.
  if (needHours.length) {
    const need = new Uint8Array(len);
    for (const i of needHours) need[i] = 1;
    const needPrefix = new Int32Array(len + 1);
    for (let i = 0; i < len; i++) needPrefix[i + 1] = needPrefix[i]! + need[i]!;
    const hours = new Float64Array(len);
    const started = new Uint8Array(len);
    const add = (i: number, h: number) => {
      if (started[i]) hours[i]! += h;
      else {
        started[i] = 1;
        hours[i] = h;
      }
    };
    for (const p of parts) {
      if (p.last < p.first) continue;
      if (needPrefix[p.last - lo + 1]! - needPrefix[p.first - lo]! === 0) continue;
      if (p.works && p.share != null) {
        for (let k = p.first; k <= p.last; k++) {
          const i = k - lo;
          if (need[i] && p.works(k)) add(i, p.share);
        }
        continue;
      }
      p.days ??= spreadDays(p, calendars);
      for (const [k, d] of p.days) {
        const i = k - lo;
        if (need[i]) add(i, d.hours);
      }
    }
    for (const c of over) c.cell.hours = hours[c.day - lo]!;
    for (const c of cells) c.cell.hours = hours[c.day - lo]!;
  }
  return { res, firstDay, lastDay, firstIndex, count, peak, weeks, months, over, cells, otWeeks };
}

/** Rows into the result, in the day engine's order (name, then date, then the cell's first assignment). */
function assemble(list: readonly Row[], resourceTasks: Record<string, string[]>, wantCells: boolean): LoadResult {
  const rows = [...list].sort(
    (a, b) => a.res.name.localeCompare(b.res.name) || a.firstDay - b.firstDay || a.firstIndex - b.firstIndex
  );
  // Cells of rows whose names compare equal interleave by date; the rest follow row order.
  const cellsOf = (pick: (r: Row) => CellRef[]) => {
    const out: OverallocCell[] = [];
    for (let i = 0; i < rows.length; ) {
      let j = i + 1;
      while (j < rows.length && rows[j]!.res.name.localeCompare(rows[i]!.res.name) === 0) j++;
      if (j - i === 1) for (const c of pick(rows[i]!)) out.push(c.cell);
      else {
        const all = rows.slice(i, j).flatMap(pick).sort((a, b) => a.day - b.day || a.index - b.index);
        for (const c of all) out.push(c.cell);
      }
      i = j;
    }
    return out;
  };
  const overtimeWeeks = rows
    .flatMap((r) => r.otWeeks.map((w) => ({ ...w, name: r.res.name })))
    .sort((a, b) => a.name.localeCompare(b.name) || a.week.week.localeCompare(b.week.week) || a.day - b.day || a.index - b.index)
    .map((w) => w.week);
  const worst = new Map<string, OvertimeWeek>();
  for (const w of overtimeWeeks) {
    const prev = worst.get(w.resourceId);
    if (w.over && (!prev || w.hours > prev.hours)) worst.set(w.resourceId, w);
  }
  // Copies: rows are shared between updates and never changed.
  const peaks = rows.map((r) => {
    const w = worst.get(r.res.id);
    return w ? { ...r.peak, overtimeCap: w.reason } : { ...r.peak };
  });
  peaks.sort((a, b) => b.peak - a.peak || b.overDays - a.overDays || a.name.localeCompare(b.name));

  const weeks: Record<string, WeekLoad[]> = {};
  const months: Record<string, MonthLoad[]> = {};
  const names: Record<string, string> = {};
  let cellCount = 0;
  let first: number | null = null;
  let last: number | null = null;
  for (const r of rows) {
    weeks[r.res.id] = r.weeks;
    months[r.res.id] = r.months;
    names[r.res.id] = r.res.name;
    cellCount += r.count;
    first = first == null ? r.firstDay : Math.min(first, r.firstDay);
    last = last == null ? r.lastDay : Math.max(last, r.lastDay);
  }
  return {
    summary: {
      cellCount,
      peaks,
      weeks,
      months,
      over: cellsOf((r) => r.over),
      resourceTasks,
      ...(overtimeWeeks.length ? { overtimeWeeks } : {}),
      names,
      first: first == null ? null : dayNumberIso(first),
      last: last == null ? null : dayNumberIso(last),
    },
    cells: wantCells ? cellsOf((r) => r.cells) : null,
  };
}

function byIntervals(input: LoadInput, opts?: { from?: string | null; to?: string | null }): LoadResult {
  const ctx = contextOf(input, opts);
  const { resourceTasks, byRes, resById } = collect(input);
  const rows: Row[] = [];
  for (const [id, entries] of byRes) {
    const row = resourceRow(resById.get(id)!, entries, ctx);
    if (row) rows.push(row);
  }
  return assemble(rows, resourceTasks, ctx.wantCells);
}

// ------------------------------------------------------------------ incremental

/**
 * Resource load kept between edits. `updateLoad` recalculates only the
 * resources whose inputs changed (their row, their assignments, or the
 * dates, calendar or pieces of the tasks they work on) and reuses the rest;
 * the result is the same as a full calculation. Adding or removing
 * assignments, or a calendar change (`calendarsKey`), recalculates all.
 */
export type LoadState = {
  result: LoadResult;
  rows: Map<string, Row>;
  sigs: Map<string, string>;
  pairs: string;
  calendarsKey: string | null;
  /** Resources recalculated by the last call. */
  recalculated: number;
};

function signatures(byRes: Map<string, Entry[]>, calendars: OverallocCalendars | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, entries] of byRes) {
    const r = entries[0]!.res;
    const parts: unknown[] = [r.id, r.name, r.type ?? null, r.max_units ?? null, r.calendar_id ?? null, r.max_overtime_week ?? null, r.availability ?? null];
    for (const e of entries) {
      const t = e.task;
      parts.push(
        e.index,
        e.a.units,
        e.a.work_hours ?? null,
        e.a.contour ?? null,
        e.a.days ?? null,
        e.a.overtime_hours ?? null,
        t.id,
        t.start_date,
        t.end_date,
        t.calendar_id ?? null,
        t.project_id ?? null,
        t.start_time ?? null,
        t.end_time ?? null,
        calendars?.segments?.(t) ?? null,
        calendars?.hoursPerDay?.(t) ?? null
      );
    }
    out.set(id, JSON.stringify(parts, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : Object.is(v, -0) ? "#-0" : v)));
  }
  return out;
}

const pairsOf = (input: LoadInput) => input.assignments.map((a) => `${a.task_id}\u0001${a.resource_id}`).join("\u0002");

/** Full calculation, kept for `updateLoad`. `calendarsKey` names the calendars' content (any change → full). */
export function loadState(input: LoadInput, opts?: { calendarsKey?: string | null }): LoadState {
  const ctx = contextOf(input);
  try {
    const { resourceTasks, byRes, resById } = collect(input);
    const rows = new Map<string, Row>();
    for (const [id, entries] of byRes) {
      const row = resourceRow(resById.get(id)!, entries, ctx);
      if (row) rows.set(id, row);
    }
    return {
      result: assemble([...rows.values()], resourceTasks, false),
      rows,
      sigs: signatures(byRes, input.calendars),
      pairs: pairsOf(input),
      calendarsKey: opts?.calendarsKey ?? null,
      recalculated: byRes.size,
    };
  } catch (err) {
    if (!(err instanceof OddDate)) throw err;
    // No rows: the next update recalculates in full.
    return { result: fromDayEngine(input), rows: new Map(), sigs: new Map(), pairs: "", calendarsKey: null, recalculated: -1 };
  }
}

/** The load after an edit (see `LoadState`). */
export function updateLoad(prev: LoadState, next: LoadInput, opts?: { calendarsKey?: string | null }): LoadState {
  const calendarsKey = opts?.calendarsKey ?? null;
  const pairs = pairsOf(next);
  if (!prev.pairs || pairs !== prev.pairs || calendarsKey == null || calendarsKey !== prev.calendarsKey) {
    return loadState(next, opts);
  }
  const ctx = contextOf(next);
  try {
    const { resourceTasks, byRes, resById } = collect(next);
    const sigs = signatures(byRes, next.calendars);
    const rows = new Map<string, Row>();
    let recalculated = 0;
    for (const [id, entries] of byRes) {
      const sig = sigs.get(id)!;
      if (prev.sigs.get(id) === sig) {
        const kept = prev.rows.get(id);
        if (kept) rows.set(id, kept);
        continue;
      }
      recalculated += 1;
      const row = resourceRow(resById.get(id)!, entries, ctx);
      if (row) rows.set(id, row);
    }
    return { result: assemble([...rows.values()], resourceTasks, false), rows, sigs, pairs, calendarsKey, recalculated };
  } catch (err) {
    if (!(err instanceof OddDate)) throw err;
    return { result: fromDayEngine(next), rows: new Map(), sigs: new Map(), pairs: "", calendarsKey: null, recalculated: -1 };
  }
}

/** Monday of the week a day number falls in, as YYYY-MM-DD (capOvertime's `mondayIso`). */
function mondayIso(k: number): string {
  const dow = (((k + 4) % 7) + 7) % 7;
  return dayNumberIso(k + (dow === 0 ? -6 : 1 - dow));
}
