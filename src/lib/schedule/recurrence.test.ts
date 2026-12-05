import { describe, expect, it } from "vitest";

import {
  generateOccurrences,
  inferRecurrencePattern,
  looksLikeMeeting,
  maskToWeekdays,
  moveText,
  occurrenceLock,
  patternFromMspRecurringData,
  patternFromRow,
  patternText,
  planRecurrenceChange,
  planSummaryText,
  recurrenceProblem,
  rowFromPattern,
  skipText,
  weekdayOf,
  weekdaysToMask,
  type ExistingOccurrence,
  type RecurrenceCalendar,
  type RecurrencePattern,
} from "@/lib/schedule/recurrence";
import { nonWorkingReason } from "@/lib/working-days";

const MON = 1;
const TUE = 2;
const THU = 4;
const FRI = 5;

/** Trinidad and Tobago 2026, as an imported project calendar carries it. */
const TT_2026: RecurrenceCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [
    { date: "2026-01-01", working: false, name: "New Year's Day" },
    { date: "2026-03-30", working: false, name: "Spiritual Baptist Liberation Day" },
    { date: "2026-04-03", working: false, name: "Good Friday" },
    { date: "2026-04-06", working: false, name: "Easter Monday" },
    { date: "2026-06-04", working: false, name: "Corpus Christi" },
    { date: "2026-06-19", working: false, name: "Labour Day" },
    { date: "2026-08-31", working: false, name: "Independence Day" },
    { date: "2026-09-24", working: false, name: "Republic Day" },
    { date: "2026-12-25", working: false, name: "Christmas Day" },
    { date: "2026-12-26", working: false, name: "Boxing Day" },
  ],
};

/** Every day worked: isolates the calendar maths of a pattern. */
const ALL_DAYS: RecurrenceCalendar = {
  weekdays: [true, true, true, true, true, true, true],
  exceptions: [],
};

function weekly(over: Partial<RecurrencePattern> = {}): RecurrencePattern {
  return {
    frequency: "weekly",
    interval: 1,
    weekdays: [THU],
    start: "2026-05-28",
    end: { kind: "count", count: 3 },
    durationDays: 1,
    nonWorking: "next",
    ...over,
  };
}

function monthly(over: Partial<RecurrencePattern> = {}): RecurrencePattern {
  return {
    frequency: "monthly",
    interval: 1,
    monthly: { mode: "day", day: 31 },
    start: "2026-01-01",
    end: { kind: "count", count: 6 },
    durationDays: 1,
    nonWorking: "next",
    ...over,
  };
}

const starts = (p: RecurrencePattern, cal: RecurrenceCalendar = null) =>
  generateOccurrences(p, cal).occurrences.map((o) => o.start);

describe("generateOccurrences: T&T holidays", () => {
  it("moves a weekly Thursday off Corpus Christi to Friday and says why", () => {
    const r = generateOccurrences(weekly(), TT_2026);
    expect(r.occurrences.map((o) => o.start)).toEqual(["2026-05-28", "2026-06-05", "2026-06-11"]);
    const moved = r.occurrences[1]!;
    expect(moved.moved).toEqual({ from: "2026-06-04", to: "2026-06-05", reason: "Corpus Christi" });
    expect(moveText(moved.moved!)).toBe("Moved to Fri: Corpus Christi");
    expect(r.skipped).toEqual([]);
  });

  it("skips the holiday instead when asked, and still makes N occurrences", () => {
    const r = generateOccurrences(weekly({ nonWorking: "skip" }), TT_2026);
    expect(r.occurrences.map((o) => o.start)).toEqual(["2026-05-28", "2026-06-11", "2026-06-18"]);
    expect(r.skipped).toEqual([{ date: "2026-06-04", reason: "Corpus Christi" }]);
    expect(skipText(r.skipped[0]!)).toBe("Skipped Thu 4 Jun 2026: Corpus Christi");
  });

  it("moves Good Friday and Easter Monday past the long weekend", () => {
    const r = generateOccurrences(
      weekly({ weekdays: [MON, FRI], start: "2026-03-30", end: { kind: "count", count: 4 } }),
      TT_2026
    );
    // Mon 30 Mar (Spiritual Baptist) → Tue 31; Fri 3 Apr (Good Friday) and
    // Mon 6 Apr (Easter Monday) → Tue 7 Apr, but only one can have it.
    expect(r.occurrences.map((o) => [o.start, o.moved?.reason ?? null])).toEqual([
      ["2026-03-31", "Spiritual Baptist Liberation Day"],
      ["2026-04-07", "Easter Monday"],
      ["2026-04-10", null],
      ["2026-04-13", null],
    ]);
    expect(r.skipped).toEqual([
      { date: "2026-04-03", reason: "Good Friday; Tue 7 Apr already has one" },
    ]);
  });

  it("uses the built-in T&T holidays when the project has no calendar", () => {
    const r = generateOccurrences(
      weekly({ weekdays: [FRI], start: "2026-12-18", end: { kind: "count", count: 3 } }),
      null
    );
    expect(r.occurrences.map((o) => [o.start, o.moved?.reason ?? null])).toEqual([
      ["2026-12-18", null],
      ["2026-12-28", "Christmas Day"],
      ["2027-01-04", "New Year's Day"],
    ]);
    expect(nonWorkingReason("2026-08-01")).toBe("Emancipation Day");
    expect(nonWorkingReason("2026-08-02")).toBe("weekend");
    expect(nonWorkingReason("2026-08-03")).toBeNull();
  });

  it("never puts two occurrences on one day when a move meets the next date", () => {
    // Every calendar day, moved off non-working days: weekends collapse onto Monday.
    const r = generateOccurrences(
      {
        frequency: "daily",
        interval: 1,
        start: "2026-07-31",
        end: { kind: "count", count: 3 },
        durationDays: 1,
        nonWorking: "next",
      },
      null
    );
    expect(r.occurrences.map((o) => o.start)).toEqual(["2026-07-31", "2026-08-03", "2026-08-04"]);
    expect(r.skipped.map((s) => s.reason)).toEqual([
      "Emancipation Day; Mon 3 Aug already has one",
      "weekend; Mon 3 Aug already has one",
    ]);
  });

  it("counts working days for 'every 2 working days'", () => {
    expect(
      starts(
        {
          frequency: "daily",
          interval: 2,
          workdaysOnly: true,
          start: "2026-07-31",
          end: { kind: "count", count: 3 },
          durationDays: 1,
          nonWorking: "skip",
        },
        null
      )
    ).toEqual(["2026-07-31", "2026-08-04", "2026-08-06"]);
  });

  it("works out each occurrence's finish in working days", () => {
    const r = generateOccurrences(weekly({ durationDays: 2 }), TT_2026);
    expect(r.occurrences.map((o) => [o.start, o.finish])).toEqual([
      ["2026-05-28", "2026-05-29"],
      // Fri 5 Jun + 2 working days runs over the weekend.
      ["2026-06-05", "2026-06-08"],
      ["2026-06-11", "2026-06-12"],
    ]);
  });
});

describe("generateOccurrences: month ends, 5th weekdays and leap years", () => {
  it("puts day 31 on the last day of shorter months", () => {
    expect(starts(monthly(), ALL_DAYS)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
  });

  it("lands on 29 February in a leap year and 28 February otherwise", () => {
    expect(
      starts(monthly({ monthly: { mode: "day", day: 29 }, start: "2027-12-01", end: { kind: "count", count: 4 } }), ALL_DAYS)
    ).toEqual(["2027-12-29", "2028-01-29", "2028-02-29", "2028-03-29"]);
    expect(
      starts(monthly({ monthly: { mode: "day", day: 30 }, start: "2027-02-01", end: { kind: "count", count: 1 } }), ALL_DAYS)
    ).toEqual(["2027-02-28"]);
    expect(
      starts(monthly({ monthly: { mode: "day", day: 30 }, start: "2028-02-01", end: { kind: "count", count: 1 } }), ALL_DAYS)
    ).toEqual(["2028-02-29"]);
  });

  it("moves a month end that falls on a weekend to the next working day", () => {
    // 28 Feb 2026 is a Saturday; 31 May 2026 a Sunday.
    const r = generateOccurrences(monthly(), TT_2026);
    expect(r.occurrences.map((o) => o.start)).toEqual([
      "2026-02-02",
      "2026-03-02",
      "2026-03-31",
      "2026-04-30",
      "2026-06-01",
      "2026-06-30",
    ]);
    // 31 Jan 2026 is a Saturday too, and Mon 2 Feb is before 28 Feb: moved.
    expect(r.occurrences[0]!.moved).toEqual({ from: "2026-01-31", to: "2026-02-02", reason: "weekend" });
  });

  it("finds the 2nd Tuesday and the last Friday", () => {
    expect(
      starts(monthly({ monthly: { mode: "nth", nth: 2, weekday: TUE }, end: { kind: "count", count: 3 } }), null)
    ).toEqual(["2026-01-13", "2026-02-10", "2026-03-10"]);
    expect(
      starts(monthly({ monthly: { mode: "nth", nth: -1, weekday: FRI }, end: { kind: "count", count: 3 } }), null)
    ).toEqual(["2026-01-30", "2026-02-27", "2026-03-27"]);
  });

  it("skips months without a 5th Friday and says so", () => {
    const r = generateOccurrences(
      monthly({ monthly: { mode: "nth", nth: 5, weekday: FRI }, end: { kind: "count", count: 3 } }),
      null
    );
    expect(r.occurrences.map((o) => o.start)).toEqual(["2026-01-30", "2026-05-29", "2026-07-31"]);
    expect(r.skipped.map((s) => s.reason)).toEqual([
      "February 2026 has no 5th Friday",
      "March 2026 has no 5th Friday",
      "April 2026 has no 5th Friday",
      "June 2026 has no 5th Friday",
    ]);
  });

  it("finds the 5th Thursday of a leap February (2032)", () => {
    expect(
      starts(
        monthly({
          monthly: { mode: "nth", nth: 5, weekday: 0 },
          start: "2032-02-01",
          end: { kind: "until", date: "2032-02-29" },
        }),
        ALL_DAYS
      )
    ).toEqual(["2032-02-29"]);
    expect(weekdayOf("2032-02-29")).toBe(0);
  });

  it("does not note skipped months after the series has ended", () => {
    const r = generateOccurrences(
      monthly({ monthly: { mode: "nth", nth: 5, weekday: FRI }, end: { kind: "count", count: 1 } }),
      null
    );
    expect(r.occurrences.map((o) => o.start)).toEqual(["2026-01-30"]);
    expect(r.skipped).toEqual([]);
  });

  it("repeats every K months from the start month", () => {
    expect(
      starts(monthly({ interval: 3, monthly: { mode: "day", day: 15 }, end: { kind: "count", count: 4 } }), ALL_DAYS)
    ).toEqual(["2026-01-15", "2026-04-15", "2026-07-15", "2026-10-15"]);
  });
});

describe("generateOccurrences: ends and intervals", () => {
  it("stops at the end date", () => {
    expect(
      starts(
        weekly({ weekdays: [MON], interval: 2, start: "2026-01-05", end: { kind: "until", date: "2026-02-16" } }),
        null
      )
    ).toEqual(["2026-01-05", "2026-01-19", "2026-02-02", "2026-02-16"]);
  });

  it("starts weekly series on the first chosen day on or after the start", () => {
    // Start on a Wednesday: Monday that week is before it.
    expect(
      starts(weekly({ weekdays: [MON, THU], start: "2026-01-07", end: { kind: "count", count: 3 } }), null)
    ).toEqual(["2026-01-08", "2026-01-12", "2026-01-15"]);
  });

  it("caps a long series and says it was cut short", () => {
    const r = generateOccurrences(
      {
        frequency: "daily",
        interval: 1,
        start: "2026-01-01",
        end: { kind: "until", date: "2029-12-31" },
        durationDays: 1,
        nonWorking: "skip",
      },
      ALL_DAYS
    );
    expect(r.occurrences).toHaveLength(500);
    expect(r.truncated).toBe(true);
  });

  it("explains a pattern it cannot generate", () => {
    expect(recurrenceProblem(weekly({ weekdays: [] }))).toBe("Pick at least one weekday.");
    expect(recurrenceProblem(weekly({ interval: 0 }))).toBe("Repeat every 1 to 99.");
    expect(recurrenceProblem(weekly({ end: { kind: "until", date: "2026-01-01" } }))).toBe(
      "The end date is before the first date."
    );
    expect(recurrenceProblem(weekly({ start: "2026-02-30" }))).toBe("Give the first date.");
    expect(recurrenceProblem(weekly())).toBeNull();
    expect(generateOccurrences(weekly({ weekdays: [] })).occurrences).toEqual([]);
  });

  it("describes patterns in words", () => {
    expect(patternText(weekly({ weekdays: [THU, MON], interval: 2 }))).toBe(
      "Every 2 weeks on Mon and Thu, 3 times"
    );
    expect(patternText(monthly({ monthly: { mode: "nth", nth: 2, weekday: TUE } }))).toBe(
      "Every month on the 2nd Tue, 6 times"
    );
    expect(
      patternText(monthly({ end: { kind: "until", date: "2026-12-31" }, durationDays: 2 }))
    ).toBe("Every month on day 31, until Thu 31 Dec 2026, 2 working days each");
  });
});

describe("storage shape", () => {
  it("uses Microsoft Project's weekday bits (Sunday = 1)", () => {
    expect(weekdaysToMask([0])).toBe(1);
    expect(weekdaysToMask([MON, THU])).toBe(2 + 16);
    expect(maskToWeekdays(64 + 2)).toEqual([1, 6]);
  });

  it("round-trips a pattern through its row", () => {
    for (const p of [
      weekly({ weekdays: [MON, FRI], interval: 2 }),
      monthly({ monthly: { mode: "nth", nth: -1, weekday: FRI }, end: { kind: "until", date: "2027-01-31" } }),
      {
        frequency: "daily",
        interval: 3,
        workdaysOnly: true,
        start: "2026-01-01",
        end: { kind: "count", count: 9 },
        durationDays: 2,
        nonWorking: "skip",
      } satisfies RecurrencePattern,
    ]) {
      expect(patternFromRow(rowFromPattern(p))).toEqual(p);
    }
  });
});

describe("planRecurrenceChange", () => {
  const TODAY = "2026-06-15";

  /** Weekly Mondays from 4 May: six occurrences, numbered and titled by the series. */
  function series(over: Partial<ExistingOccurrence>[] = []): ExistingOccurrence[] {
    const dates = ["2026-05-04", "2026-05-11", "2026-05-18", "2026-06-15", "2026-06-22", "2026-06-29"];
    return dates.map((d, i) => ({
      id: `t${i + 1}`,
      title: `Site meeting ${i + 1}`,
      index: i + 1,
      start: d,
      finish: d,
      status: "todo",
      progress: 0,
      ...(over[i] ?? {}),
    }));
  }

  const started: Partial<ExistingOccurrence>[] = [
    { status: "done", progress: 100, actualFinish: "2026-05-04" },
    { status: "done", progress: 100 },
    { status: "in_progress", progress: 50 },
  ];

  it("keeps started occurrences and moves the future ones to the new weekday", () => {
    const existing = series(started);
    const generated = generateOccurrences(
      weekly({ weekdays: [TUE], start: "2026-05-04", end: { kind: "count", count: 9 } }),
      TT_2026
    );
    const plan = planRecurrenceChange({ existing, generated, from: TODAY, title: "Site meeting" });
    expect(plan.keep.filter((k) => k.reason !== "unchanged").map((k) => [k.id, k.reason])).toEqual([
      ["t1", "finished"],
      ["t2", "finished"],
      ["t3", "started"],
    ]);
    expect(plan.remove.map((r) => r.id)).toEqual(["t4", "t5", "t6"]);
    // Tuesdays from today: 16, 23, 30 Jun (the 9 run 5 May–30 Jun).
    expect(plan.add.map((a) => [a.start, a.index, a.title])).toEqual([
      ["2026-06-16", 4, "Site meeting 4"],
      ["2026-06-23", 5, "Site meeting 5"],
      ["2026-06-30", 6, "Site meeting 6"],
    ]);
    expect(planSummaryText(plan)).toBe("Adds 3, removes 3, keeps 3 (2 finished, 1 started)");
  });

  it("keeps past occurrences nobody started, and future ones with comments or links", () => {
    const existing = series([{}, {}, {}, { hasActivity: true }, { hasSuccessors: true }, {}]);
    const generated = generateOccurrences(
      weekly({ weekdays: [TUE], start: "2026-05-04", end: { kind: "count", count: 9 } }),
      TT_2026
    );
    const plan = planRecurrenceChange({ existing, generated, from: TODAY, title: "Site meeting" });
    const held = plan.keep.filter((k) => k.reason !== "unchanged");
    expect(held.map((k) => [k.id, k.reason])).toEqual([
      ["t1", "past"],
      ["t2", "past"],
      ["t3", "past"],
      ["t4", "activity"],
      ["t5", "linked"],
    ]);
    expect(plan.remove.map((r) => r.id)).toEqual(["t6"]);
    expect(planSummaryText(plan)).toBe(
      "Adds 3, removes 1, keeps 5 (3 past, 1 has comments, 1 other tasks link to it)"
    );
    // New numbers follow the highest kept one.
    expect(plan.add.map((a) => a.index)).toEqual([6, 7, 8]);
  });

  it("keeps future occurrences that still fit and only renumbers or re-times them", () => {
    const existing = series(started);
    // Same Mondays, 2 working days each now, and the series renamed.
    const generated = generateOccurrences(
      weekly({ weekdays: [MON], start: "2026-05-04", end: { kind: "count", count: 9 }, durationDays: 2 }),
      TT_2026
    );
    const plan = planRecurrenceChange({
      existing: existing.map((o) => (o.id === "t5" ? { ...o, title: "Site meeting with client" } : o)),
      generated,
      from: TODAY,
      title: "Progress meeting",
      previousTitle: "Site meeting",
    });
    expect(plan.add).toEqual([]);
    expect(plan.remove).toEqual([]);
    expect(plan.update).toEqual([
      { id: "t4", title: "Progress meeting 4", finish: "2026-06-16" },
      // Renamed by hand: the title stays.
      { id: "t5", finish: "2026-06-23" },
      { id: "t6", title: "Progress meeting 6", finish: "2026-06-30" },
    ]);
    expect(planSummaryText(plan)).toBe(
      "Adds 0, removes 0, keeps 3 (2 finished, 1 started); 3 stay as they are"
    );
    expect(plan.span).toEqual({ start: "2026-05-04", finish: "2026-06-30" });
  });

  it("never doubles up on a day a kept occurrence already has", () => {
    const existing = series([{}, {}, {}, { status: "in_progress", progress: 10 }]);
    const generated = generateOccurrences(
      weekly({ weekdays: [MON, TUE], start: "2026-06-15", end: { kind: "count", count: 2 } }),
      TT_2026
    );
    const plan = planRecurrenceChange({ existing, generated, from: TODAY, title: "Site meeting" });
    expect(plan.add.map((a) => a.start)).toEqual(["2026-06-16"]);
  });

  it("adds everything for a new series, past dates included", () => {
    const generated = generateOccurrences(weekly(), TT_2026);
    const plan = planRecurrenceChange({ existing: [], generated, from: null, title: "Safety walk" });
    expect(plan.add.map((a) => [a.title, a.start])).toEqual([
      ["Safety walk 1", "2026-05-28"],
      ["Safety walk 2", "2026-06-05"],
      ["Safety walk 3", "2026-06-11"],
    ]);
    expect(plan.moves).toEqual([{ from: "2026-06-04", to: "2026-06-05", reason: "Corpus Christi" }]);
    expect(plan.span).toEqual({ start: "2026-05-28", finish: "2026-06-11" });
  });

  it("locks occurrences that are started, finished, cancelled or in the past", () => {
    const base: ExistingOccurrence = {
      id: "x",
      title: "x",
      index: 1,
      start: "2026-07-01",
      finish: "2026-07-01",
      status: "todo",
      progress: 0,
    };
    expect(occurrenceLock(base, TODAY)).toBeNull();
    expect(occurrenceLock({ ...base, actualStart: "2026-06-30" }, TODAY)).toBe("started");
    expect(occurrenceLock({ ...base, status: "na" }, TODAY)).toBe("cancelled");
    expect(occurrenceLock({ ...base, start: "2026-06-01" }, TODAY)).toBe("past");
    expect(occurrenceLock({ ...base, hasNote: true }, TODAY)).toBe("note");
  });
});

describe("looksLikeMeeting", () => {
  it("spots meetings and walks", () => {
    expect(looksLikeMeeting("Site meeting")).toBe(true);
    expect(looksLikeMeeting("Safety walk 3")).toBe(true);
    expect(looksLikeMeeting("Weekly progress review")).toBe(true);
    expect(looksLikeMeeting("Toolbox talk")).toBe(true);
    expect(looksLikeMeeting("Pour slab L2")).toBe(false);
    expect(looksLikeMeeting("Concrete cube tests")).toBe(false);
  });
});

describe("inferRecurrencePattern (Microsoft Project files)", () => {
  function occ(p: RecurrencePattern, cal: RecurrenceCalendar) {
    return generateOccurrences(p, cal).occurrences.map((o) => ({ start: o.start, finish: o.finish }));
  }

  it("reads a weekly series back, holiday moves and all", () => {
    const p = weekly({ weekdays: [THU], start: "2026-05-28", end: { kind: "count", count: 6 } });
    const dates = occ(p, TT_2026);
    // Corpus Christi (Thu 4 Jun) moved to Fri 5 Jun.
    expect(dates.map((d) => d.start)).toContain("2026-06-05");
    const inferred = inferRecurrencePattern(dates, TT_2026);
    expect(inferred).toMatchObject({
      frequency: "weekly",
      interval: 1,
      weekdays: [THU],
      start: "2026-05-28",
      end: { kind: "count", count: 6 },
      nonWorking: "next",
    });
    expect(occ(inferred!, TT_2026)).toEqual(dates);
  });

  it("reads every 2 weeks on Mon and Thu, 2 working days each", () => {
    const p = weekly({ interval: 2, weekdays: [MON, THU], start: "2026-07-06", durationDays: 2, end: { kind: "count", count: 8 } });
    const dates = occ(p, TT_2026);
    const inferred = inferRecurrencePattern(dates, TT_2026)!;
    expect(inferred).toMatchObject({ frequency: "weekly", interval: 2, weekdays: [MON, THU], durationDays: 2 });
    expect(occ(inferred, TT_2026)).toEqual(dates);
  });

  it("reads monthly on the 2nd Tuesday and on the last Friday", () => {
    const second: RecurrencePattern = {
      frequency: "monthly",
      interval: 1,
      monthly: { mode: "nth", nth: 2, weekday: TUE },
      start: "2026-01-01",
      end: { kind: "count", count: 6 },
      durationDays: 1,
      nonWorking: "next",
    };
    expect(inferRecurrencePattern(occ(second, TT_2026), TT_2026)).toMatchObject({
      frequency: "monthly",
      monthly: { mode: "nth", nth: 2, weekday: TUE },
    });
    const last: RecurrencePattern = { ...second, monthly: { mode: "nth", nth: -1, weekday: FRI } };
    const inferred = inferRecurrencePattern(occ(last, ALL_DAYS), ALL_DAYS)!;
    expect(occ(inferred, ALL_DAYS)).toEqual(occ(last, ALL_DAYS));
  });

  it("reads monthly on day 31 (short months on their last day)", () => {
    const p: RecurrencePattern = {
      frequency: "monthly",
      interval: 1,
      monthly: { mode: "day", day: 31 },
      start: "2026-01-01",
      end: { kind: "count", count: 6 },
      durationDays: 1,
      nonWorking: "next",
    };
    const dates = occ(p, ALL_DAYS);
    expect(occ(inferRecurrencePattern(dates, ALL_DAYS)!, ALL_DAYS)).toEqual(dates);
  });

  it("reads every working day as daily, working days only", () => {
    const p: RecurrencePattern = {
      frequency: "daily",
      interval: 1,
      workdaysOnly: true,
      start: "2026-06-01",
      end: { kind: "count", count: 10 },
      durationDays: 1,
      nonWorking: "next",
    };
    const dates = occ(p, TT_2026);
    expect(inferRecurrencePattern(dates, TT_2026)).toMatchObject({ frequency: "daily", workdaysOnly: true });
  });

  it("gives up on dates with no pattern", () => {
    const dates = ["2026-06-01", "2026-06-03", "2026-06-17", "2026-07-30", "2026-09-02"].map((start) => ({ start }));
    expect(inferRecurrencePattern(dates, TT_2026)).toBeNull();
    expect(inferRecurrencePattern([], TT_2026)).toBeNull();
  });
});

describe("patternFromMspRecurringData", () => {
  const blank = {
    type: null,
    period: null,
    daysOfWeek: null,
    monthDay: null,
    monthItem: null,
    monthPosition: null,
    occurrences: null,
    fromDate: null,
    toDate: null,
  };
  const fallback = { start: "2026-06-01", durationDays: 1, count: 4 };

  it("reads weekly bits (Sunday = 1) and the relative monthly encoding", () => {
    expect(
      patternFromMspRecurringData({ ...blank, type: 6, period: 2, daysOfWeek: 2 | 16, occurrences: 5 }, fallback)
    ).toMatchObject({ frequency: "weekly", interval: 2, weekdays: [MON, THU], end: { kind: "count", count: 5 } });
    expect(
      patternFromMspRecurringData({ ...blank, type: 5, monthItem: TUE + 2, monthPosition: 1, toDate: "2026-12-31" }, fallback)
    ).toMatchObject({ frequency: "monthly", monthly: { mode: "nth", nth: 2, weekday: TUE }, end: { kind: "until", date: "2026-12-31" } });
    expect(patternFromMspRecurringData({ ...blank, type: 4, monthDay: 15 }, fallback)).toMatchObject({
      monthly: { mode: "day", day: 15 },
      end: { kind: "count", count: 4 },
    });
    expect(patternFromMspRecurringData({ ...blank, type: 2 }, fallback)).toBeNull();
  });
});
