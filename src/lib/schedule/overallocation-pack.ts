import type { OverallocCell, OverallocResult, OvertimeWeek } from "@/lib/schedule/overallocation";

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

export type OverallocWire = OverallocResult | PackedOverallocation;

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

/**
 * Pack for the wire. Returns the result unchanged when a cell carries a field
 * this format does not know, or `over` holds a cell that is not in `cells`,
 * so nothing is ever lost.
 */
export function packOverallocation(result: OverallocResult): OverallocWire {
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
