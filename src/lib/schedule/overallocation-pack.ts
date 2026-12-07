import type {
  LoadOverview,
  OverallocCell,
  OverallocResult,
  OvertimeWeek,
  ResourcePeak,
  WeekLoad,
} from "@/lib/schedule/overallocation";

/**
 * Resource load (OverallocResult) in a compact wire form for the Gantt.
 *
 * The result holds one cell per resource per working day: 35,568 cells for a
 * 5,000-task import with 350 resources, 6.3 MB of JSON in every Schedule page
 * and every Gantt refresh, mostly repeated keys, resource names and ids.
 * Packed, each cell is a resource index, a day number and three numbers;
 * `unpackOverallocation` rebuilds exactly the same result (1.30.1).
 */
export type PackedOverallocation = {
  packed: 1;
  /** [id, name] per resource index used by cells. */
  resources: [string, string][];
  /** Per cell: resource index. */
  r: number[];
  /** Per cell: day number (days since 1970-01-01), when every date is plain YYYY-MM-DD. */
  day?: number[];
  /** Per cell: the date string otherwise. */
  date?: string[];
  units: number[];
  maxUnits: number[];
  hours: number[];
  /** Cell index → overtime hours (only cells that have it). */
  overtime?: Record<number, number>;
  /** Cell index → overtime cap reason (only cells that have it). */
  overtimeCap?: Record<number, string>;
  /** Indices into the cells of the `over` list. */
  over: number[];
  resourceTasks?: Record<string, string[]>;
  overtimeWeeks?: OvertimeWeek[];
};

/**
 * The load without day cells (1.48.0, `OverallocResult.overview`): what the
 * Gantt's load strip, resources drawer and import page read. 3.1 MB packed
 * with cells on a 5,000-task, 350-resource programme; about 0.3 MB this way.
 * `unpackOverallocation` rebuilds exactly the same result.
 */
export type PackedLoadOverview = {
  packed: 2;
  cellCount: number;
  /** [id, name] per resource with load, worst first (the peaks' order). */
  resources: [string, string][];
  /** Per resource: its peak (highest daily load as a fraction of max units), max units then, over days. */
  peak: number[];
  peakMaxUnits: number[];
  peakOverDays: number[];
  /** Resource index → overtime cap reason (only those that have one). */
  peakOvertimeCap?: Record<number, string>;
  /** Per resource: how many weeks follow for it (weeks run resource by resource). */
  weekCount: number[];
  /** Per week: Monday's day number, as the gap from the resource's week before (the first from 0). */
  week: number[];
  /** Per week: the worst day's units and max units, and the days over. */
  units: number[];
  maxUnits: number[];
  overDays: number[];
  /** Per week, only if some week's peak is not units / max units (the fold always makes it so). */
  weekPeak?: number[];
  /** Week index → overtime cap reason (only weeks that have one). */
  weekOvertimeCap?: Record<number, string>;
  resourceTasks?: Record<string, string[]>;
  overtimeWeeks?: OvertimeWeek[];
};

export type OverallocWire = OverallocResult | PackedOverallocation | PackedLoadOverview;

const DAY_MS = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function dayOf(iso: string): number | null {
  if (!ISO_RE.test(iso)) return null;
  const day = Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
  return Number.isFinite(day) && isoOf(day) === iso ? day : null;
}

function isoOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

const CELL_KEYS = new Set([
  "resourceId",
  "resourceName",
  "date",
  "units",
  "maxUnits",
  "hours",
  "overtime",
  "overtimeCap",
]);

export function isPackedOverallocation(v: OverallocWire | null | undefined): v is PackedOverallocation {
  return Boolean(v && (v as PackedOverallocation).packed === 1);
}

export function isPackedLoadOverview(v: OverallocWire | null | undefined): v is PackedLoadOverview {
  return Boolean(v && (v as PackedLoadOverview).packed === 2);
}

const PEAK_KEYS = new Set(["resourceId", "name", "peak", "maxUnits", "overDays", "overtimeCap"]);
const WEEK_KEYS = new Set(["week", "peak", "overDays", "units", "maxUnits", "overtimeCap"]);
const RESULT_KEYS = new Set(["cells", "over", "resourceTasks", "overtimeWeeks", "overview"]);

const onlyKeys = (v: object, keys: Set<string>) => Object.keys(v).every((k) => keys.has(k));
/** The week's peak as `weeklyLoad` works it out from the worst day. */
const weekPeakOf = (units: number, maxUnits: number) => (maxUnits > 0 ? units / maxUnits : units);

/**
 * Pack an overview (`OverallocResult.overview`). Returns the result unchanged
 * when it holds anything this format does not know (cells next to it, an
 * extra field, a name that differs between peaks and names), so nothing is
 * ever lost.
 */
function packLoadOverview(result: OverallocResult, ov: LoadOverview): OverallocWire {
  if (result.cells.length || result.over.length || !onlyKeys(result, RESULT_KEYS)) return result;
  if (!onlyKeys(ov, new Set(["cellCount", "peaks", "weeks", "names"]))) return result;
  const index = new Map<string, number>();
  const resources: [string, string][] = [];
  const peak: number[] = [];
  const peakMaxUnits: number[] = [];
  const peakOverDays: number[] = [];
  const peakOvertimeCap: Record<number, string> = {};
  let hasPeakCap = false;
  for (const [i, p] of ov.peaks.entries()) {
    if (!onlyKeys(p, PEAK_KEYS) || index.has(p.resourceId)) return result;
    if (!Object.hasOwn(ov.names, p.resourceId) || ov.names[p.resourceId] !== p.name) return result;
    index.set(p.resourceId, i);
    resources.push([p.resourceId, p.name]);
    peak.push(p.peak);
    peakMaxUnits.push(p.maxUnits);
    peakOverDays.push(p.overDays);
    if ("overtimeCap" in p) {
      if (p.overtimeCap === undefined) return result;
      peakOvertimeCap[i] = p.overtimeCap;
      hasPeakCap = true;
    }
  }
  if (Object.keys(ov.names).length !== resources.length) return result;
  for (const id of Object.keys(ov.weeks)) if (!index.has(id) || !ov.weeks[id]!.length) return result;
  const weekCount: number[] = [];
  const week: number[] = [];
  const units: number[] = [];
  const maxUnits: number[] = [];
  const overDays: number[] = [];
  const weekPeak: number[] = [];
  let derived = true;
  const weekOvertimeCap: Record<number, string> = {};
  let hasWeekCap = false;
  for (const [id] of resources) {
    const list: WeekLoad[] = Object.hasOwn(ov.weeks, id) ? ov.weeks[id]! : [];
    weekCount.push(list.length);
    let prev = 0;
    for (const w of list) {
      if (!onlyKeys(w, WEEK_KEYS)) return result;
      const k = week.length;
      week.push(w.week - prev);
      prev = w.week;
      units.push(w.units);
      maxUnits.push(w.maxUnits);
      overDays.push(w.overDays);
      weekPeak.push(w.peak);
      if (!Object.is(w.peak, weekPeakOf(w.units, w.maxUnits))) derived = false;
      if ("overtimeCap" in w) {
        if (w.overtimeCap === undefined) return result;
        weekOvertimeCap[k] = w.overtimeCap;
        hasWeekCap = true;
      }
    }
  }
  return {
    packed: 2,
    cellCount: ov.cellCount,
    resources,
    peak,
    peakMaxUnits,
    peakOverDays,
    ...(hasPeakCap ? { peakOvertimeCap } : {}),
    weekCount,
    week,
    units,
    maxUnits,
    overDays,
    ...(derived ? {} : { weekPeak }),
    ...(hasWeekCap ? { weekOvertimeCap } : {}),
    ...(result.resourceTasks ? { resourceTasks: result.resourceTasks } : {}),
    ...(result.overtimeWeeks ? { overtimeWeeks: result.overtimeWeeks } : {}),
  };
}

function unpackLoadOverview(wire: PackedLoadOverview): OverallocResult {
  const peaks: ResourcePeak[] = [];
  const weeks: Record<string, WeekLoad[]> = {};
  const names: Record<string, string> = {};
  let k = 0;
  for (const [i, [resourceId, name]] of wire.resources.entries()) {
    const p: ResourcePeak = {
      resourceId,
      name,
      peak: wire.peak[i]!,
      maxUnits: wire.peakMaxUnits[i]!,
      overDays: wire.peakOverDays[i]!,
    };
    const cap = wire.peakOvertimeCap?.[i];
    if (cap !== undefined) p.overtimeCap = cap;
    peaks.push(p);
    names[resourceId] = name;
    const n = wire.weekCount[i] ?? 0;
    if (!n) continue;
    const list: WeekLoad[] = [];
    let prev = 0;
    for (let j = 0; j < n; j++, k++) {
      const units = wire.units[k]!;
      const maxUnits = wire.maxUnits[k]!;
      prev += wire.week[k]!;
      const w: WeekLoad = {
        week: prev,
        peak: wire.weekPeak ? wire.weekPeak[k]! : weekPeakOf(units, maxUnits),
        overDays: wire.overDays[k]!,
        units,
        maxUnits,
      };
      const wcap = wire.weekOvertimeCap?.[k];
      if (wcap !== undefined) w.overtimeCap = wcap;
      list.push(w);
    }
    weeks[resourceId] = list;
  }
  return {
    cells: [],
    over: [],
    ...(wire.resourceTasks ? { resourceTasks: wire.resourceTasks } : {}),
    ...(wire.overtimeWeeks ? { overtimeWeeks: wire.overtimeWeeks } : {}),
    overview: { cellCount: wire.cellCount, peaks, weeks, names },
  };
}

/**
 * Pack for the wire. Returns the result unchanged when a cell carries a field
 * this format does not know, or `over` holds a cell that is not in `cells`,
 * so nothing is ever lost.
 */
export function packOverallocation(result: OverallocResult): OverallocWire {
  if (result.overview) return packLoadOverview(result, result.overview);
  const resIndex = new Map<string, number>();
  const resources: [string, string][] = [];
  const cellIndex = new Map<OverallocCell, number>();
  const r: number[] = [];
  const days: number[] = [];
  const dates: string[] = [];
  let allDays = true;
  const units: number[] = [];
  const maxUnits: number[] = [];
  const hours: number[] = [];
  const overtime: Record<number, number> = {};
  const overtimeCap: Record<number, string> = {};
  let hasOvertime = false;
  let hasCap = false;
  for (const [i, c] of result.cells.entries()) {
    for (const k of Object.keys(c)) if (!CELL_KEYS.has(k)) return result;
    const key = `${c.resourceId}\u0000${c.resourceName}`;
    let ri = resIndex.get(key);
    if (ri === undefined) {
      ri = resources.length;
      resIndex.set(key, ri);
      resources.push([c.resourceId, c.resourceName]);
    }
    r.push(ri);
    dates.push(c.date);
    if (allDays) {
      const d = dayOf(c.date);
      if (d === null) allDays = false;
      else days.push(d);
    }
    units.push(c.units);
    maxUnits.push(c.maxUnits);
    hours.push(c.hours);
    if ("overtime" in c) {
      if (c.overtime === undefined) return result;
      overtime[i] = c.overtime;
      hasOvertime = true;
    }
    if ("overtimeCap" in c) {
      if (c.overtimeCap === undefined) return result;
      overtimeCap[i] = c.overtimeCap;
      hasCap = true;
    }
    cellIndex.set(c, i);
  }
  const over: number[] = [];
  for (const c of result.over) {
    const i = cellIndex.get(c);
    if (i === undefined) return result;
    over.push(i);
  }
  return {
    packed: 1,
    resources,
    r,
    ...(allDays ? { day: days } : { date: dates }),
    units,
    maxUnits,
    hours,
    ...(hasOvertime ? { overtime } : {}),
    ...(hasCap ? { overtimeCap } : {}),
    over,
    ...(result.resourceTasks ? { resourceTasks: result.resourceTasks } : {}),
    ...(result.overtimeWeeks ? { overtimeWeeks: result.overtimeWeeks } : {}),
  };
}

/** The OverallocResult a packed value came from (plain results pass through). */
export function unpackOverallocation(wire: OverallocWire): OverallocResult {
  if (isPackedLoadOverview(wire)) return unpackLoadOverview(wire);
  if (!isPackedOverallocation(wire)) return wire;
  const cells: OverallocCell[] = wire.r.map((ri, i) => {
    const [resourceId, resourceName] = wire.resources[ri]!;
    const cell: OverallocCell = {
      resourceId,
      resourceName,
      date: wire.day ? isoOf(wire.day[i]!) : wire.date![i]!,
      units: wire.units[i]!,
      maxUnits: wire.maxUnits[i]!,
      hours: wire.hours[i]!,
    };
    const ot = wire.overtime?.[i];
    if (ot !== undefined) cell.overtime = ot;
    const cap = wire.overtimeCap?.[i];
    if (cap !== undefined) cell.overtimeCap = cap;
    return cell;
  });
  return {
    cells,
    over: wire.over.map((i) => cells[i]!),
    ...(wire.resourceTasks ? { resourceTasks: wire.resourceTasks } : {}),
    ...(wire.overtimeWeeks ? { overtimeWeeks: wire.overtimeWeeks } : {}),
  };
}
