/**
 * Work contours: how an assignment's hours are shaped across its days.
 *
 * Pure and import-free, so both effort.ts (durations) and timephased.ts (the
 * spreading engine) can use it without importing each other.
 *
 * Microsoft Project's eight predefined contours split the assignment into
 * ten equal parts, each worked at a percentage of the assigned units
 * ("Mastering Microsoft Project", table 10.2, "Contour Segment
 * Percentages"). The peak part is the assigned units, so a contour never
 * puts anyone above the units they were given; the hours it does not use
 * have to go somewhere, which is why Project stretches fixed-units and
 * fixed-work tasks (duration ÷ the average below).
 */

export const CONTOURS = [
  "flat",
  "back_loaded",
  "front_loaded",
  "double_peak",
  "early_peak",
  "late_peak",
  "bell",
  "turtle",
] as const;
export type Contour = (typeof CONTOURS)[number];

/** Null / unknown `schedule_assignments.contour` reads as this. */
export const DEFAULT_CONTOUR: Contour = "flat";

export const CONTOUR_LABEL: Record<Contour, string> = {
  flat: "Flat",
  back_loaded: "Back loaded",
  front_loaded: "Front loaded",
  double_peak: "Double peak",
  early_peak: "Early peak",
  late_peak: "Late peak",
  bell: "Bell",
  turtle: "Turtle",
};

/** One plain line for the picker. */
export const CONTOUR_HINT: Record<Contour, string> = {
  flat: "The same hours every day.",
  back_loaded: "Starts light and builds to full time at the end.",
  front_loaded: "Full time at the start, tapering off.",
  double_peak: "Two busy spells, quiet in between.",
  early_peak: "Ramps up quickly, peaks early, then tapers.",
  late_peak: "Builds slowly, peaks late, then drops off.",
  bell: "Light at both ends, full time in the middle.",
  turtle: "Like bell, with a longer full-time middle.",
};

/** % of the assigned units in each tenth of the assignment (Project's table). */
export const CONTOUR_SEGMENTS: Record<Contour, readonly number[]> = {
  flat: [100, 100, 100, 100, 100, 100, 100, 100, 100, 100],
  back_loaded: [10, 15, 25, 50, 50, 75, 75, 100, 100, 100],
  front_loaded: [100, 100, 100, 75, 75, 50, 50, 25, 15, 10],
  double_peak: [25, 50, 100, 50, 25, 25, 50, 100, 50, 25],
  early_peak: [25, 50, 100, 100, 75, 50, 50, 25, 15, 10],
  late_peak: [10, 15, 25, 50, 50, 75, 100, 100, 50, 25],
  bell: [10, 20, 40, 80, 100, 100, 80, 40, 20, 10],
  turtle: [25, 50, 75, 100, 100, 100, 100, 75, 50, 25],
};

export function contourOf(raw: unknown): Contour {
  return (CONTOURS as readonly unknown[]).includes(raw) ? (raw as Contour) : DEFAULT_CONTOUR;
}

export function isContour(raw: unknown): raw is Contour {
  return (CONTOURS as readonly unknown[]).includes(raw);
}

/** Average share of the peak (flat 1, back loaded 0.6, bell 0.5, turtle 0.7). */
export function contourAverage(contour: Contour | string | null | undefined): number {
  const seg = CONTOUR_SEGMENTS[contourOf(contour)];
  return seg.reduce((n, p) => n + p, 0) / (seg.length * 100);
}

/**
 * Microsoft Project XML `<WorkContour>`: 0 Flat, 1 Back Loaded, 2 Front
 * Loaded, 3 Double Peak, 4 Early Peak, 5 Late Peak, 6 Bell, 7 Turtle,
 * 8 Contoured (edited by hand; the hours are in `<TimephasedData>`).
 */
export const MSP_CONTOURED = 8;

export function contourToMsp(contour: Contour | string | null | undefined, handEdited = false): number {
  return handEdited ? MSP_CONTOURED : CONTOURS.indexOf(contourOf(contour));
}

/** Null for "Contoured" (8) and anything unknown. */
export function contourFromMsp(raw: number | null | undefined): Contour | null {
  if (raw == null || !Number.isInteger(raw) || raw < 0 || raw >= CONTOURS.length) return null;
  return CONTOURS[raw]!;
}

/**
 * Weight of each of `days` whole days, as % of the assigned units: the
 * average of the contour over that day's share of the assignment. Flat gives
 * 100 every day. The weights always add up to days × 100 × the average, so
 * a contour keeps its shape however many days it is stretched over.
 */
export function contourWeights(contour: Contour | string | null | undefined, days: number): number[] {
  const n = Math.max(0, Math.floor(days));
  const seg = CONTOUR_SEGMENTS[contourOf(contour)];
  const parts = seg.length;
  const out: number[] = [];
  // In units of 1 / (parts × n): day i covers [parts·i, parts·i + parts), part s covers [n·s, n·s + n).
  for (let i = 0; i < n; i++) {
    const lo = parts * i;
    const hi = lo + parts;
    let w = 0;
    const first = Math.floor(lo / n);
    const last = Math.min(parts - 1, Math.floor((hi - 1) / n));
    for (let s = first; s <= last; s++) {
      const overlap = Math.min(hi, n * s + n) - Math.max(lo, n * s);
      if (overlap > 0) w += overlap * seg[s]!;
    }
    out.push(w / parts);
  }
  return out;
}

/**
 * Fewest whole working days that fit `hours` without any day going above
 * `units` × `hoursPerDay` under the contour. Flat is the effort.ts rule,
 * hours ÷ (hours per day × units) rounded up. Null when units or hours per
 * day are not above zero.
 */
export function contourDays(
  hours: number,
  units: number,
  hoursPerDay: number,
  contour: Contour | string | null | undefined
): number | null {
  if (!(units > 0) || !(hoursPerDay > 0) || !Number.isFinite(units) || !Number.isFinite(hoursPerDay)) {
    return null;
  }
  const work = Number.isFinite(hours) && hours > 0 ? hours : 0;
  const daily = units * hoursPerDay;
  const flat = Math.max(1, Math.ceil(work / daily - 1e-6));
  const c = contourOf(contour);
  if (c === "flat" || work === 0) return flat;
  const limit = Math.ceil(flat / contourAverage(c)) + 2;
  for (let n = flat; n <= Math.min(limit, 3660); n++) {
    const w = contourWeights(c, n);
    const sum = w.reduce((a, b) => a + b, 0);
    const peak = Math.max(...w);
    if ((work * peak) / sum <= daily * (1 + 1e-6)) return n;
  }
  return Math.min(limit, 3660);
}

/**
 * Most hours that fit in `days` whole working days without any day going
 * above `units` × `hoursPerDay` under the contour: the inverse of
 * `contourDays`. Flat is days × hours per day × units. 0 when units or
 * hours per day are not above zero.
 */
export function contourCapacity(
  days: number,
  units: number,
  hoursPerDay: number,
  contour: Contour | string | null | undefined
): number {
  const n = Math.floor(days);
  if (!(n > 0) || !(units > 0) || !(hoursPerDay > 0) || !Number.isFinite(units) || !Number.isFinite(hoursPerDay)) {
    return 0;
  }
  const daily = units * hoursPerDay;
  const c = contourOf(contour);
  if (c === "flat") return n * daily;
  const w = contourWeights(c, n);
  const sum = w.reduce((a, b) => a + b, 0);
  const peak = Math.max(...w);
  return peak > 0 ? (daily * sum) / peak : 0;
}
