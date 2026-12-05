/**
 * The calendar index (working-days.ts) must answer exactly as the original
 * day-by-day rule. The reference below is the pre-index code, verbatim.
 */
import { describe, expect, it } from "vitest";

import {
  countWorkingDays,
  isWorkingDay,
  workingDaysBetween,
  type WorkCalendar,
} from "@/lib/working-days";

// ---- reference: the original implementation ------------------------------
const FIXED = new Set(["01-01", "03-30", "05-30", "06-19", "08-01", "08-31", "09-24", "12-25", "12-26"]);
const refYmd = (d: Date) => d.toISOString().slice(0, 10);
function refIsWorkingDay(date: Date | string, calendar?: WorkCalendar | null): boolean {
  const iso = typeof date === "string" ? date.slice(0, 10) : refYmd(date);
  if (calendar && calendar.weekdays.length === 7) {
    const ex = calendar.exceptions.find((e) => e.date === iso);
    if (ex) return ex.working;
    const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
    return Boolean(calendar.weekdays[day]);
  }
  const d = typeof date === "string" ? new Date(`${iso}T12:00:00Z`) : date;
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  if (FIXED.has(refYmd(d).slice(5))) return false;
  return true;
}
function refCount(from: string, to: string, calendar?: WorkCalendar | null): number {
  if (to < from) return 0;
  let n = 0;
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (d <= end) {
    if (refIsWorkingDay(d, calendar)) n += 1;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}
function refBetween(from: string, to: string, calendar?: WorkCalendar | null): number {
  const next = (iso: string, step: number) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + step);
    return refYmd(d);
  };
  if (to === from) return 0;
  if (to > from) return refCount(from, next(to, -1), calendar);
  return -refCount(to, next(from, -1), calendar);
}

// ---- generators ------------------------------------------------------------
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}
const DAY = 86_400_000;
const isoAt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function randomCalendar(rnd: () => number): WorkCalendar {
  const weekdays = Array.from({ length: 7 }, () => rnd() < 0.7);
  const exceptions: { date: string; working: boolean }[] = [];
  const n = Math.floor(rnd() * 80);
  for (let i = 0; i < n; i++) {
    const ms = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 3000) * DAY;
    exceptions.push({ date: isoAt(ms), working: rnd() < 0.3 });
  }
  // Duplicates (the first one wins) and odd dates nobody can match.
  if (exceptions.length) exceptions.push({ date: exceptions[0]!.date, working: !exceptions[0]!.working });
  exceptions.push({ date: "2025-02-30", working: true });
  exceptions.push({ date: "2025-03-03T00:00:00Z", working: false });
  return { weekdays, exceptions };
}

/** The value, or "throws" (the original throws on some odd input: so must the index). */
function outcome<T>(fn: () => T): T | "throws" {
  try {
    return fn();
  } catch {
    return "throws";
  }
}

const ODD = ["2025-02-29", "2024-02-29", "2025-02-30", "2025-1-5", "2025-04-31", "0099-06-01", "2025-03-03T08:00"];

describe("calendar index matches the original rule", () => {
  it("isWorkingDay on random calendars and dates", () => {
    const rnd = rng(7);
    for (let c = 0; c < 40; c++) {
      const cal = c % 10 === 9 ? null : randomCalendar(rnd);
      for (let i = 0; i < 400; i++) {
        const iso = isoAt(Date.UTC(2023, 6, 1) + Math.floor(rnd() * 3700) * DAY);
        expect(isWorkingDay(iso, cal)).toBe(refIsWorkingDay(iso, cal));
        const asDate = new Date(`${iso}T05:00:00Z`);
        expect(isWorkingDay(asDate, cal)).toBe(refIsWorkingDay(asDate, cal));
      }
      for (const odd of ODD) {
        expect(outcome(() => isWorkingDay(odd, cal))).toBe(outcome(() => refIsWorkingDay(odd, cal)));
      }
    }
  });

  it("countWorkingDays and workingDaysBetween on random spans", () => {
    const rnd = rng(11);
    for (let c = 0; c < 18; c++) {
      const cal = c % 6 === 5 ? null : randomCalendar(rnd);
      for (let i = 0; i < 60; i++) {
        const a = isoAt(Date.UTC(2023, 0, 1) + Math.floor(rnd() * 3700) * DAY);
        const b = isoAt(Date.UTC(2023, 0, 1) + Math.floor(rnd() * 3700) * DAY);
        expect(countWorkingDays(a, b, cal)).toBe(refCount(a, b, cal));
        expect(workingDaysBetween(a, b, cal)).toBe(refBetween(a, b, cal));
      }
      for (const odd of ODD) {
        expect(outcome(() => countWorkingDays(odd, "2025-06-30", cal))).toBe(outcome(() => refCount(odd, "2025-06-30", cal)));
        expect(outcome(() => countWorkingDays("2024-12-01", odd, cal))).toBe(outcome(() => refCount("2024-12-01", odd, cal)));
      }
    }
  }, 60_000);

  it("weekday-only and empty calendars, invalid weekday lists", () => {
    const sixDay: WorkCalendar = { weekdays: [false, true, true, true, true, true, true], exceptions: [] };
    const none: WorkCalendar = { weekdays: [false, false, false, false, false, false, false], exceptions: [] };
    const broken = { weekdays: [true, true], exceptions: [{ date: "2025-01-06", working: false }] } as WorkCalendar;
    for (const cal of [sixDay, none, broken]) {
      expect(countWorkingDays("2025-01-01", "2026-12-31", cal)).toBe(refCount("2025-01-01", "2026-12-31", cal));
      expect(isWorkingDay("2025-01-06", cal)).toBe(refIsWorkingDay("2025-01-06", cal));
    }
  });

  it("long spans across decades and before 1970", () => {
    const rnd = rng(3);
    const cal = randomCalendar(rnd);
    for (const [a, b] of [
      ["1965-03-01", "1975-08-15"],
      ["2027-01-04", "2056-12-31"],
      ["2000-02-28", "2000-03-01"],
      ["1900-02-27", "1900-03-02"],
    ] as const) {
      expect(countWorkingDays(a, b, cal)).toBe(refCount(a, b, cal));
      expect(countWorkingDays(a, b, null)).toBe(refCount(a, b, null));
    }
  });

  it("a calendar edited into a new object or list is re-read", () => {
    const cal: WorkCalendar = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };
    expect(countWorkingDays("2025-01-06", "2025-01-10", cal)).toBe(5);
    cal.exceptions = [{ date: "2025-01-08", working: false }];
    expect(countWorkingDays("2025-01-06", "2025-01-10", cal)).toBe(4);
    cal.exceptions.push({ date: "2025-01-09", working: false });
    expect(countWorkingDays("2025-01-06", "2025-01-10", cal)).toBe(3);
    cal.weekdays[1] = false;
    expect(countWorkingDays("2025-01-06", "2025-01-10", cal)).toBe(2);
  });
});
