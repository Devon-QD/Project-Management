import type {
  CanonicalTask,
  UnsupportedField,
} from "@/modules/schedule/import/types";

/**
 * Lag conversion shared by every import path. EdgeProjects stores lag as whole
 * working days (`task_dependencies.lag_days int`), so anything finer or in
 * calendar ("elapsed") time is converted and flagged as approximate.
 */

/** Working days per elapsed (calendar) day on a 5-day week. */
const WORK_PER_CAL_DAY = 5 / 7;

export type LagResult = {
  days: number;
  /** True when rounding / elapsed / percent conversion changed the meaning. */
  approx: boolean;
  /** Percent-of-predecessor lag (resolved later against its duration). */
  percent?: number;
  /** Unit text we could not read (number then treated as days). */
  unknownUnit?: string;
};

const UNIT_DAYS: Record<string, { perUnit: (mpd: number) => number; elapsed: boolean }> = {
  "": { perUnit: () => 1, elapsed: false },
  d: { perUnit: () => 1, elapsed: false },
  dy: { perUnit: () => 1, elapsed: false },
  day: { perUnit: () => 1, elapsed: false },
  days: { perUnit: () => 1, elapsed: false },
  wd: { perUnit: () => 1, elapsed: false },
  ed: { perUnit: () => WORK_PER_CAL_DAY, elapsed: true },
  eday: { perUnit: () => WORK_PER_CAL_DAY, elapsed: true },
  edays: { perUnit: () => WORK_PER_CAL_DAY, elapsed: true },
  w: { perUnit: () => 5, elapsed: false },
  wk: { perUnit: () => 5, elapsed: false },
  wks: { perUnit: () => 5, elapsed: false },
  week: { perUnit: () => 5, elapsed: false },
  weeks: { perUnit: () => 5, elapsed: false },
  ew: { perUnit: () => 5, elapsed: true },
  ewk: { perUnit: () => 5, elapsed: true },
  eweek: { perUnit: () => 5, elapsed: true },
  eweeks: { perUnit: () => 5, elapsed: true },
  h: { perUnit: (mpd) => 60 / mpd, elapsed: false },
  hr: { perUnit: (mpd) => 60 / mpd, elapsed: false },
  hrs: { perUnit: (mpd) => 60 / mpd, elapsed: false },
  hour: { perUnit: (mpd) => 60 / mpd, elapsed: false },
  hours: { perUnit: (mpd) => 60 / mpd, elapsed: false },
  eh: { perUnit: () => WORK_PER_CAL_DAY / 24, elapsed: true },
  ehr: { perUnit: () => WORK_PER_CAL_DAY / 24, elapsed: true },
  m: { perUnit: (mpd) => 1 / mpd, elapsed: false },
  min: { perUnit: (mpd) => 1 / mpd, elapsed: false },
  mins: { perUnit: (mpd) => 1 / mpd, elapsed: false },
  minute: { perUnit: (mpd) => 1 / mpd, elapsed: false },
  minutes: { perUnit: (mpd) => 1 / mpd, elapsed: false },
  mo: { perUnit: () => 20, elapsed: false },
  mon: { perUnit: () => 20, elapsed: false },
  mons: { perUnit: () => 20, elapsed: false },
  month: { perUnit: () => 20, elapsed: false },
  months: { perUnit: () => 20, elapsed: false },
  emo: { perUnit: () => 30 * WORK_PER_CAL_DAY, elapsed: true },
  emon: { perUnit: () => 30 * WORK_PER_CAL_DAY, elapsed: true },
};

function finish(raw: number, exactWhole: boolean): LagResult {
  const days = Math.round(raw);
  return { days: Object.is(days, -0) ? 0 : days, approx: !exactWhole || days !== raw };
}

/**
 * Lag text from CSV / Excel: "+2", "+2d", "+3 days", "-1ed", "+2w", "+4h",
 * "+1mo", "+50%". `minutesPerDay` is the working day (default 480).
 */
export function lagFromText(
  sign: string,
  amount: string,
  unitRaw: string,
  minutesPerDay = 480
): LagResult {
  const n = Number(amount) * (sign.trim() === "-" ? -1 : 1);
  if (!Number.isFinite(n)) return { days: 0, approx: true };
  const unit = unitRaw.trim().toLowerCase().replace(/\.$/, "");
  if (unit === "%" || unit === "e%") {
    return { days: 0, approx: true, percent: n };
  }
  const def = UNIT_DAYS[unit];
  if (!def) {
    return { ...finish(n, true), approx: true, unknownUnit: unitRaw.trim() };
  }
  return finish(n * def.perUnit(Math.max(1, minutesPerDay)), !def.elapsed);
}

/**
 * MSPDI <LinkLag> is tenths of a minute; <LagFormat> says how it was entered.
 * Elapsed formats count 24h days, so dividing by the working day (the old
 * behaviour) made "2ed" import as 6 days.
 *   3 m · 4 em · 5 h · 6 eh · 7 d · 8 ed · 9 w · 10 ew · 11 mo · 12 emo
 *   19 % · 20 e%   (35+ are the "estimated" variants of the same units)
 */
export function lagFromMspdi(
  linkLag: number,
  lagFormat: number | null,
  minutesPerDay: number
): LagResult {
  const fmt = lagFormat != null && lagFormat >= 35 ? lagFormat - 32 : lagFormat;
  if (fmt === 19 || fmt === 20) {
    // Percent lags: LinkLag holds the percentage (MS Project stores 50% as 50).
    return { days: 0, approx: true, percent: linkLag };
  }
  const minutes = linkLag / 10;
  const elapsed = fmt === 4 || fmt === 6 || fmt === 8 || fmt === 10 || fmt === 12;
  if (elapsed) return finish((minutes / 1440) * WORK_PER_CAL_DAY, false);
  return finish(minutes / Math.max(1, minutesPerDay), true);
}

/** Whole working days between two ISO dates (Mon–Fri), inclusive of start. */
export function workingDaysBetween(startIso: string, finishIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const f = Date.parse(`${finishIso}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(f) || f < s) return 0;
  let n = 0;
  for (let t = s; t <= f; t += 86_400_000) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) n += 1;
    if (n > 5000) break;
  }
  return n;
}

/** Resolve a percent lag against the predecessor's duration (working days). */
export function percentLagDays(
  percent: number,
  predStart: string | null,
  predFinish: string | null
): number {
  if (!predStart || !predFinish) return 0;
  return Math.round((workingDaysBetween(predStart, predFinish) * percent) / 100);
}

/**
 * After all tasks are parsed: turn percent lags into days and record one
 * "Lag converted" row so the report says what will look different.
 */
export function resolveLagNotes(
  tasks: CanonicalTask[],
  unsupported: UnsupportedField[]
) {
  const byUid = new Map(tasks.map((t) => [t.uid, t]));
  let approx = 0;
  let sample: string | null = null;
  for (const t of tasks) {
    for (const p of t.predecessors) {
      if (p.lagPercent != null) {
        const pred = byUid.get(p.uid);
        p.lagDays = percentLagDays(
          p.lagPercent,
          pred?.start ?? null,
          pred?.finish ?? null
        );
        sample ??= `${t.name}: ${p.lagPercent}% lag → ${p.lagDays} day(s)`;
        delete p.lagPercent;
        p.lagApprox = true;
      }
      if (p.lagApprox) {
        approx += 1;
        sample ??= `${t.name}: lag → ${p.lagDays} working day(s)`;
      }
    }
  }
  if (approx) {
    unsupported.push({
      area: "task",
      field: "Lag converted to whole working days",
      count: approx,
      sample,
    });
  }
}
