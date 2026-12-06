/**
 * countWorkingDays / isWorkingDay (calendar index since 1.30.0) against the
 * 1.24.1 day-by-day walk, on random calendars, spans and odd date strings.
 */
import { describe, expect, it } from "vitest";

import { countWorkingDays, isWorkingDay, type WorkCalendar } from "@/lib/working-days";

// ---- reference: the code as of 1.26.0 (unchanged since 1.24.1) ----
const FIXED = new Set(["01-01", "03-30", "05-30", "06-19", "08-01", "08-31", "09-24", "12-25", "12-26"]);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

function refIsWorkingDay(date: Date | string, calendar?: WorkCalendar | null): boolean {
  const iso = typeof date === "string" ? date.slice(0, 10) : ymd(date);
  if (calendar && calendar.weekdays.length === 7) {
    const ex = calendar.exceptions.find((e) => e.date === iso);
    if (ex) return ex.working;
    const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
    return Boolean(calendar.weekdays[day]);
  }
  const d = typeof date === "string" ? new Date(`${iso}T12:00:00Z`) : date;
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  if (FIXED.has(ymd(d).slice(5))) return false;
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

/** The value, or that it threw (both versions throw on some odd strings). */
function outcome<T>(fn: () => T): T | "throws" {
  try {
    return fn();
  } catch {
    return "throws";
  }
}

// ---- random inputs ----
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const BASE = Date.UTC(1995, 0, 1);
const isoAt = (r: () => number, spanDays: number) =>
  new Date(BASE + Math.floor(r() * spanDays) * 86_400_000).toISOString().slice(0, 10);

function calendar(r: () => number): WorkCalendar | null | undefined {
  const roll = r();
  if (roll < 0.15) return null;
  if (roll < 0.2) return undefined;
  if (roll < 0.25) return { weekdays: [true, false], exceptions: [] }; // not 7 days: default rule
  const exceptions: WorkCalendar["exceptions"] = [];
  const n = Math.floor(r() * 24);
  for (let i = 0; i < n; i++) {
    const date =
      r() < 0.9 ? isoAt(r, 365 * 40) : ["2025-02-30", "2025-1-5", "", "2025-01-05T00:00", "garbage"][i % 5]!;
    exceptions.push({ date, working: r() < 0.5 });
    // Same date twice, opposite answer: the first one wins.
    if (r() < 0.1) exceptions.push({ date, working: !exceptions.at(-1)!.working });
  }
  return { weekdays: Array.from({ length: 7 }, () => r() < 0.6), exceptions };
}

const ODD = ["2025-02-30", "2025-1-5", "", "2025-01-05T00:00", "1969-12-31", "1960-02-29", "2024-02-29", "9999-12-31"];
/** Span ends: a walk to 9999 in the reference takes seconds. */
const ODD_ENDS = ODD.filter((s) => !s.startsWith("9999"));

describe("countWorkingDays matches the 1.24.1 walk", () => {
  it("on random calendars and spans", { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 120; seed++) {
      const r = rng(seed);
      const cal = calendar(r);
      for (let k = 0; k < 10; k++) {
        const from = r() < 0.05 ? ODD_ENDS[Math.floor(r() * ODD_ENDS.length)]! : isoAt(r, 365 * 40);
        const fromMs = Date.parse(`${from}T00:00:00Z`);
        const to =
          r() < 0.05
            ? ODD_ENDS[Math.floor(r() * ODD_ENDS.length)]!
            : r() < 0.08 || !Number.isFinite(fromMs)
              ? isoAt(r, 365 * 40)
              : new Date(fromMs + Math.floor(r() * 800 - 30) * 86_400_000).toISOString().slice(0, 10);
        expect(outcome(() => countWorkingDays(from, to, cal)), `seed ${seed}: ${from}..${to}`).toBe(
          outcome(() => refCount(from, to, cal))
        );
      }
    }
  });

  it("across a 29-year span, block edges and before 1970", { timeout: 60_000 }, () => {
    const cal = calendar(rng(7))!;
    for (const [a, b] of [
      ["2000-01-01", "2029-12-31"],
      ["1969-12-25", "1970-01-10"],
      ["1955-03-01", "1971-06-30"],
      ["2024-02-28", "2024-03-01"],
      ["2025-05-05", "2025-05-05"],
    ] as const) {
      for (const c of [cal, null]) expect(countWorkingDays(a, b, c)).toBe(refCount(a, b, c));
    }
  });

  it("sees exceptions added to a calendar it has already counted", () => {
    const cal: WorkCalendar = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };
    expect(countWorkingDays("2026-03-02", "2026-03-06", cal)).toBe(5);
    cal.exceptions.push({ date: "2026-03-04", working: false });
    expect(countWorkingDays("2026-03-02", "2026-03-06", cal)).toBe(4);
    cal.weekdays[6] = true;
    expect(countWorkingDays("2026-03-02", "2026-03-07", cal)).toBe(5);
    cal.exceptions = [{ date: "2026-03-07", working: false }];
    expect(countWorkingDays("2026-03-02", "2026-03-07", cal)).toBe(5);
  });
});

describe("isWorkingDay matches the 1.24.1 lookup", () => {
  it("for strings and Dates on random calendars", { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed * 31);
      const cal = calendar(r);
      for (let k = 0; k < 40; k++) {
        const iso = r() < 0.1 ? ODD[Math.floor(r() * ODD.length)]! : isoAt(r, 365 * 40);
        expect(outcome(() => isWorkingDay(iso, cal)), `${seed} ${iso}`).toBe(
          outcome(() => refIsWorkingDay(iso, cal))
        );
        const withTime = `${iso}T23:30:00Z`;
        expect(outcome(() => isWorkingDay(withTime, cal))).toBe(outcome(() => refIsWorkingDay(withTime, cal)));
        const d = new Date(`${iso}T12:00:00Z`);
        if (Number.isFinite(d.getTime())) expect(isWorkingDay(d, cal)).toBe(refIsWorkingDay(d, cal));
      }
    }
  });
});
