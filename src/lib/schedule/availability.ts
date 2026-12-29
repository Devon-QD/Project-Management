/**
 * Resource availability over time (1.40), as Microsoft Project's Resource
 * Availability table: periods with a start, an end and the units available
 * (a crane on hire from March, a gang that grows from 2 to 6). A resource
 * with no periods has its Max units for all time. With periods, a day in
 * one has that period's units and a day outside all of them has none, as
 * in Project.
 *
 * Over-allocation, the load strip and levelling read units through here.
 * Pure (no I/O).
 */

import { formatIsoDate } from "@/lib/format";

export type AvailabilityPeriod = {
  /** YYYY-MM-DD; null = from the start. */
  from: string | null;
  /** YYYY-MM-DD, inclusive; null = with no end. */
  to: string | null;
  /** 1 = 100%. 0 = not available. */
  units: number;
};

export const MAX_AVAILABILITY_PERIODS = 50;
/** Most units a period can have (a gang of 100). */
export const MAX_AVAILABLE_UNITS = 100;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function day(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.slice(0, 10);
  return ISO.test(s) ? s : null;
}

/**
 * Read stored or typed periods forgivingly: bad rows are dropped, a period
 * that ends before it starts is turned round, and they come back in date
 * order (from the start first).
 */
export function parseAvailability(raw: unknown): AvailabilityPeriod[] {
  if (!Array.isArray(raw)) return [];
  const out: AvailabilityPeriod[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const units = typeof r.units === "number" ? r.units : Number(r.units);
    if (!Number.isFinite(units) || units < 0) continue;
    let from = day(r.from);
    let to = day(r.to);
    if (from && to && to < from) [from, to] = [to, from];
    out.push({ from, to, units: Math.min(MAX_AVAILABLE_UNITS, Math.round(units * 10000) / 10000) });
    if (out.length >= MAX_AVAILABILITY_PERIODS) break;
  }
  return out.sort((a, b) => (a.from ?? "").localeCompare(b.from ?? "") || (a.to ?? "￿").localeCompare(b.to ?? "￿"));
}

/** Periods that overlap, by row number (1-based), for the form to point at. */
export function overlappingPeriods(periods: readonly AvailabilityPeriod[]): [number, number] | null {
  for (let i = 0; i < periods.length; i++) {
    for (let j = i + 1; j < periods.length; j++) {
      const a = periods[i]!;
      const b = periods[j]!;
      const aFrom = a.from ?? "";
      const bFrom = b.from ?? "";
      const aTo = a.to ?? "￿";
      const bTo = b.to ?? "￿";
      if (aFrom <= bTo && bFrom <= aTo) return [i + 1, j + 1];
    }
  }
  return null;
}

export type AvailabilityOwner = {
  max_units?: number | null;
  availability?: readonly AvailabilityPeriod[] | null;
};

/** Max units with no periods: null or 0 reads as 1 (100%). */
export function baseUnits(r: AvailabilityOwner): number {
  return r.max_units != null && r.max_units > 0 ? r.max_units : 1;
}

export function hasAvailability(r: AvailabilityOwner): boolean {
  return Boolean(r.availability && r.availability.length);
}

/** Units available on a day (YYYY-MM-DD). */
export function unitsOn(r: AvailabilityOwner, date: string): number {
  const periods = r.availability;
  if (!periods || !periods.length) return baseUnits(r);
  for (const p of periods) {
    if ((p.from == null || p.from <= date) && (p.to == null || date <= p.to)) return p.units;
  }
  return 0;
}

/**
 * Units by engine day number (`dayOf` turns YYYY-MM-DD into the engine's
 * day), for the load engines' inner loops. Several resources (one person
 * on several projects) share the most any of them has that day.
 */
export function unitsByDay(
  owners: readonly AvailabilityOwner[],
  dayOf: (iso: string) => number
): { constant: number | null; at: (day: number) => number } {
  if (!owners.some(hasAvailability)) {
    const c = owners.length ? Math.max(...owners.map(baseUnits)) : 1;
    return { constant: c, at: () => c };
  }
  const tables = owners.map((o) =>
    hasAvailability(o)
      ? {
          base: null as number | null,
          periods: o.availability!.map((p) => ({
            lo: p.from ? dayOf(p.from) : -Infinity,
            hi: p.to ? dayOf(p.to) : Infinity,
            units: p.units,
          })),
        }
      : { base: baseUnits(o), periods: [] }
  );
  return {
    constant: null,
    at: (d: number) => {
      let best = 0;
      for (const t of tables) {
        if (t.base != null) {
          best = Math.max(best, t.base);
          continue;
        }
        for (const p of t.periods) {
          if (d >= p.lo && d <= p.hi) {
            best = Math.max(best, p.units);
            break;
          }
        }
      }
      return best;
    },
  };
}

function shiftIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * One set of periods giving, each day, the most units any of `owners` has
 * (one person on several projects). Null when none of them has periods.
 */
export function mergeAvailability(owners: readonly AvailabilityOwner[]): AvailabilityPeriod[] | null {
  if (!owners.some(hasAvailability)) return null;
  const points = new Set<string>();
  for (const o of owners) {
    for (const p of o.availability ?? []) {
      if (p.from) points.add(p.from);
      if (p.to) points.add(shiftIso(p.to, 1));
    }
  }
  const starts = [...points].sort();
  const best = (date: string) => Math.max(...owners.map((o) => unitsOn(o, date)));
  const out: AvailabilityPeriod[] = [];
  const push = (from: string | null, to: string | null, units: number) => {
    const last = out[out.length - 1];
    if (last && last.units === units) last.to = to;
    else out.push({ from, to, units });
  };
  if (!starts.length) return [{ from: null, to: null, units: best("2000-01-01") }];
  push(null, shiftIso(starts[0]!, -1), best(shiftIso(starts[0]!, -1)));
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i]!;
    const next = starts[i + 1];
    push(from, next ? shiftIso(next, -1) : null, best(from));
  }
  return out;
}

/** "100% from the start to 28 Feb 2027, 200% from 1 Mar 2027": for titles and checks. */
export function describeAvailability(periods: readonly AvailabilityPeriod[]): string {
  return periods
    .map((p) => {
      const pct = `${Math.round(p.units * 100)}%`;
      const from = p.from ? `from ${formatIsoDate(p.from)}` : "from the start";
      const to = p.to ? ` to ${formatIsoDate(p.to)}` : "";
      return `${pct} ${from}${to}`;
    })
    .join(", ");
}

/** Project's five cost rate tables (1.40): A is the default. */
export const RATE_TABLES = ["A", "B", "C", "D", "E"] as const;
export type RateTable = (typeof RATE_TABLES)[number];

export function rateTableOf(v: unknown): RateTable {
  return typeof v === "string" && (RATE_TABLES as readonly string[]).includes(v) ? (v as RateTable) : "A";
}
