/**
 * Day stepping without a Date (1.48.0): the working-day axis, the scheduling
 * engine's next day and its date check answer exactly as before, for real
 * days, odd stored dates and the ends of years 0000–9999.
 */
import { describe, expect, it } from "vitest";

import * as old from "@/lib/schedule/__fixtures__/working-days-1.24.1";
import {
  dayNumberIso,
  isoDayNumber,
  shiftIsoDay,
  startsWithRealDay,
  workingDayAxis,
  type WorkCalendar,
} from "@/lib/working-days";

const DAY_MS = 86_400_000;
const viaDate = (k: number) => new Date(k * DAY_MS).toISOString().slice(0, 10);
/** auto-schedule.ts's next day before 1.48.0. */
const oldShift = (d: string, step: number) =>
  new Date(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) + step * DAY_MS).toISOString().slice(0, 10);
const outcome = (fn: () => string) => {
  try {
    return { value: fn() };
  } catch (err) {
    return { threw: (err as Error).constructor.name };
  }
};

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("day numbers without a Date", () => {
  it("formats every day of 1900–2200 and the ends of 0000–9999 as Date does", () => {
    const from = isoDayNumber("1900-01-01")!;
    const to = isoDayNumber("2200-12-31")!;
    for (let k = from; k <= to; k++) expect(dayNumberIso(k)).toBe(viaDate(k));
    const min = isoDayNumber("0000-01-01")!;
    const max = isoDayNumber("9999-12-31")!;
    for (const k of [min - 2, min - 1, min, min + 1, min + 59, min + 60, max - 1, max, max + 1, max + 400]) {
      expect(dayNumberIso(k)).toBe(viaDate(k));
    }
  });

  it("moves a date as the engine did, odd dates and throws included", () => {
    const inputs = [
      "2026-12-07",
      "2028-02-28",
      "2028-02-29",
      "2027-12-31T17:00",
      "0000-01-01",
      "9999-12-31",
      "2027-02-30",
      "2027-02-31",
      "2027-13-01",
      "2027-00-10",
      "27-01-01",
      "",
      "abcd-ef-gh",
      "+010000-01-01",
    ];
    for (const d of inputs) {
      for (const step of [1, -1, 7, -400, 0, 0.5]) {
        expect(outcome(() => shiftIsoDay(d, step)), `${d} ${step}`).toEqual(outcome(() => oldShift(d, step)));
      }
    }
  });

  it("says a value starts with a real day only when the old check would pass it", () => {
    const oldValid = (v: string) =>
      /^\d{4}-\d{2}-\d{2}/.test(v) && Number.isFinite(Date.parse(`${v.slice(0, 10)}T00:00:00Z`));
    for (const v of ["2026-12-07", "2026-12-07T08:00", "2028-02-29", "2027-02-29", "2027-02-30", "2027-1-01", "x"]) {
      if (startsWithRealDay(v)) expect(oldValid(v)).toBe(true);
    }
    expect(startsWithRealDay("2027-02-29")).toBe(false);
    expect(startsWithRealDay("2028-02-29T10:00")).toBe(true);
  });
});

describe("working-day axis stepped by day number", () => {
  const week = (days: number[]) => [0, 1, 2, 3, 4, 5, 6].map((d) => days.includes(d));

  function calendars(seed: number): (WorkCalendar | null)[] {
    const r = rng(seed);
    const out: (WorkCalendar | null)[] = [null, { weekdays: week([1, 2, 3, 4, 5]), exceptions: [] }];
    for (let c = 0; c < 4; c++) {
      const days = [0, 1, 2, 3, 4, 5, 6].filter(() => r() < 0.7);
      const exceptions: WorkCalendar["exceptions"] = [];
      for (let i = 0; i < 40; i++) {
        const k = isoDayNumber("2025-01-01")! + Math.floor(r() * 2000);
        exceptions.push({ date: dayNumberIso(k), working: r() < 0.5 });
      }
      // The same day twice, the second saying otherwise: the axis takes the last.
      exceptions.push({ date: "2026-03-02", working: false }, { date: "2026-03-02", working: true });
      exceptions.push({ date: "2026-02-30", working: true }, { date: "2026-03-03T00:00", working: false });
      out.push({ weekdays: week(days.length ? days : [3]), exceptions });
    }
    // Not seven weekdays: the built-in week.
    out.push({ weekdays: [true, true], exceptions: [] } as unknown as WorkCalendar);
    return out;
  }

  const queries = (origin: string, r: () => number) => {
    const base = isoDayNumber(origin.slice(0, 10)) ?? isoDayNumber("2026-01-05")!;
    const dates: string[] = [origin, "2027-02-30", "2026-03-02T12:00"];
    for (let i = 0; i < 60; i++) dates.push(dayNumberIso(base + Math.floor((r() - 0.3) * 2500)));
    const indexes: number[] = [];
    for (let i = 0; i < 40; i++) indexes.push(Math.floor((r() - 0.3) * 1500));
    return { dates, indexes };
  };

  for (const origin of ["2026-01-05", "2025-06-01", "0000-01-04", "9999-11-20", "2027-02-30", "2026-01-05T09:00"]) {
    it(`answers as the 1.24.1 axis from ${origin}`, () => {
      const r = rng(origin.length * 7919 + origin.charCodeAt(3));
      for (const cal of calendars(origin.charCodeAt(2))) {
        const a = workingDayAxis(origin, cal);
        const b = old.workingDayAxis(origin, cal);
        const { dates, indexes } = queries(origin, r);
        // Interleaved, so both walk forward and back in the same order.
        for (let i = 0; i < Math.max(dates.length, indexes.length); i++) {
          const d = dates[i];
          // An origin with a time throws on the first step, in both.
          if (d !== undefined) {
            expect(outcome(() => String(a.index(d))), `${origin} index ${d}`).toEqual(outcome(() => String(b.index(d))));
          }
          const k = indexes[i];
          if (k !== undefined) expect(outcome(() => a.at(k)), `${origin} at ${k}`).toEqual(outcome(() => b.at(k)));
        }
      }
    });
  }
});
