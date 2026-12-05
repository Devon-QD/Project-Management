import { describe, expect, it } from "vitest";

import {
  addWorkMinutes,
  bothCalendarsHoursOn,
  calendarHoursOn,
  dayRanges,
  describeRanges,
  hasWorkingTimes,
  hoursPerDayFromTimes,
  normalizeRanges,
  normalizeWeekTimes,
  parseHm,
  rangesError,
  rangesMinutes,
  shortDays,
  splitOvernight,
  standardDayRanges,
  startingTimes,
  toTimedWorkCalendar,
  weekdaysFromTimes,
  workMinutesBetween,
  workMinutesOnDay,
  WORKING_TIMES_PRESETS,
  type TimeRange,
  type WeekTimes,
} from "@/lib/schedule/working-time";
import { isWorkingDay, toWorkCalendar } from "@/lib/working-days";

// March 2027: Mon 1, Fri 5, Sat 6, Sun 7, Mon 8 … Wed 17, Fri 19.
const LUNCH: TimeRange[] = [
  { from: "08:00", to: "12:00" },
  { from: "13:00", to: "17:00" },
];

/** Office hours with a half-day Friday. */
const OFFICE: WeekTimes = [[], LUNCH, LUNCH, LUNCH, LUNCH, [{ from: "08:00", to: "12:00" }], []];

/** Night shift Mon–Fri 22:00–06:00, stored either side of midnight. */
const NIGHT: WeekTimes = [
  [],
  [{ from: "22:00", to: "24:00" }],
  [
    { from: "00:00", to: "06:00" },
    { from: "22:00", to: "24:00" },
  ],
  [
    { from: "00:00", to: "06:00" },
    { from: "22:00", to: "24:00" },
  ],
  [
    { from: "00:00", to: "06:00" },
    { from: "22:00", to: "24:00" },
  ],
  [
    { from: "00:00", to: "06:00" },
    { from: "22:00", to: "24:00" },
  ],
  [{ from: "00:00", to: "06:00" }],
];

const row = (times: WeekTimes | null, extra: Partial<Parameters<typeof toTimedWorkCalendar>[0]> = {}) =>
  toTimedWorkCalendar({
    weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: day >= 1 && day <= 5 })),
    exceptions: [],
    hours_per_day: times ? hoursPerDayFromTimes(times) : 8,
    working_times: times,
    ...extra,
  });

describe("times of day", () => {
  it("reads HH:MM, allows 24:00 and refuses nonsense", () => {
    expect(parseHm("07:30")).toBe(450);
    expect(parseHm("7:05")).toBe(425);
    expect(parseHm("24:00")).toBe(1440);
    expect(parseHm("08:00:00")).toBe(480);
    expect(parseHm("24:30")).toBeNull();
    expect(parseHm("12:60")).toBeNull();
    expect(parseHm("noon")).toBeNull();
  });

  it("sorts pieces, joins overlaps and keeps touching shifts apart", () => {
    expect(
      normalizeRanges([
        { from: "13:00", to: "17:00" },
        { from: "08:00", to: "12:00" },
        { from: "11:00", to: "12:30" },
        { from: "17:00", to: "17:00" },
        { from: "bad", to: "10:00" },
      ])
    ).toEqual([
      { from: "08:00", to: "12:30" },
      { from: "13:00", to: "17:00" },
    ]);
    expect(
      normalizeRanges([
        { from: "14:00", to: "22:00" },
        { from: "06:00", to: "14:00" },
      ])
    ).toEqual([
      { from: "06:00", to: "14:00" },
      { from: "14:00", to: "22:00" },
    ]);
    expect(rangesMinutes(LUNCH)).toBe(480);
    expect(describeRanges(LUNCH)).toBe("08:00–12:00, 13:00–17:00");
    expect(describeRanges([])).toBe("Day off");
  });

  it("says plainly why pieces can't be saved", () => {
    expect(rangesError(LUNCH)).toBeNull();
    expect(rangesError([{ from: "22:00", to: "06:00" }])).toMatch(/past midnight/);
    expect(rangesError([{ from: "08:00", to: "08:00" }])).toMatch(/no time/);
    expect(rangesError([{ from: "8am", to: "12:00" }])).toMatch(/HH:MM/);
    expect(
      rangesError([
        { from: "08:00", to: "12:00" },
        { from: "11:00", to: "15:00" },
      ])
    ).toBe("08:00–12:00 and 11:00–15:00 overlap.");
  });

  it("splits an overnight shift at midnight onto the next day", () => {
    expect(splitOvernight(1, "22:00", "06:00")).toEqual([
      { day: 1, range: { from: "22:00", to: "24:00" } },
      { day: 2, range: { from: "00:00", to: "06:00" } },
    ]);
    // Saturday night runs into Sunday (0).
    expect(splitOvernight(6, "20:00", "02:00").map((p) => p.day)).toEqual([6, 0]);
    expect(splitOvernight(3, "22:00", "00:00")).toEqual([{ day: 3, range: { from: "22:00", to: "24:00" } }]);
    expect(splitOvernight(3, "07:00", "16:00")).toEqual([{ day: 3, range: { from: "07:00", to: "16:00" } }]);
  });
});

describe("stored working times", () => {
  it("reads seven lists or an object keyed by weekday, and none as null", () => {
    expect(normalizeWeekTimes(OFFICE)).toEqual(OFFICE);
    expect(normalizeWeekTimes({ 1: LUNCH, 5: [{ from: "08:00", to: "12:00" }] })).toEqual([
      [],
      LUNCH,
      [],
      [],
      [],
      [{ from: "08:00", to: "12:00" }],
      [],
    ]);
    expect(normalizeWeekTimes(JSON.stringify(OFFICE))).toEqual(OFFICE);
    expect(normalizeWeekTimes(null)).toBeNull();
    expect(normalizeWeekTimes([[], [], [], [], [], [], []])).toBeNull();
    expect(normalizeWeekTimes([LUNCH])).toBeNull();
    expect(normalizeWeekTimes("not json")).toBeNull();
  });

  it("keeps hours per day as the most common working day", () => {
    expect(hoursPerDayFromTimes(OFFICE)).toBe(8);
    // Mon 2 h, Tue–Fri 8 h, Sat 6 h.
    expect(hoursPerDayFromTimes(NIGHT)).toBe(8);
    expect(hoursPerDayFromTimes(WORKING_TIMES_PRESETS.find((p) => p.key === "two_shifts")!.times)).toBe(16);
    expect(hoursPerDayFromTimes(WORKING_TIMES_PRESETS.find((p) => p.key === "24_hours")!.times)).toBe(24);
    // A tie goes to the longer day.
    expect(hoursPerDayFromTimes([[], LUNCH, [{ from: "08:00", to: "12:00" }], [], [], [], []])).toBe(8);
    expect(hoursPerDayFromTimes(null)).toBeNull();
  });

  it("keeps the weekday flags in step with the pieces", () => {
    expect(weekdaysFromTimes(NIGHT).map((d) => d.working)).toEqual([false, true, true, true, true, true, true]);
  });

  it("gives exactly the day-based calendar when there are no working times", () => {
    const stored = {
      weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: day !== 0 })),
      exceptions: [{ date: "2027-03-17", name: "Holiday", working: false }],
      hours_per_day: 7.5,
    };
    expect(toTimedWorkCalendar(stored)).toEqual(toWorkCalendar(stored));
    expect(Object.keys(toTimedWorkCalendar(stored)).sort()).toEqual(["exceptions", "weekdays"]);
    expect(hasWorkingTimes(toTimedWorkCalendar(stored))).toBe(false);
    expect(calendarHoursOn(toTimedWorkCalendar(stored))).toBeNull();
  });

  it("starts the editor from the calendar's own hours, else a standard day on its working weekdays", () => {
    expect(startingTimes({ weekdays: [], exceptions: [], working_times: OFFICE })).toEqual(OFFICE);
    const std = startingTimes({
      weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: day >= 1 && day <= 6 })),
      exceptions: [],
      hours_per_day: 8,
    });
    expect(std[0]).toEqual([]);
    expect(std[6]).toEqual(LUNCH);
  });
});

describe("lunch breaks", () => {
  const cal = row(OFFICE);

  it("counts the hours worked each day, a half-day Friday as 4 h", () => {
    expect(workMinutesOnDay(cal, "2027-03-01")).toBe(480);
    expect(workMinutesOnDay(cal, "2027-03-05")).toBe(240);
    expect(workMinutesOnDay(cal, "2027-03-06")).toBe(0);
    const hoursOn = calendarHoursOn(cal)!;
    expect(["2027-03-01", "2027-03-05", "2027-03-06"].map(hoursOn)).toEqual([8, 4, 0]);
    expect([...shortDays(cal, ["2027-03-04", "2027-03-05", "2027-03-06"])]).toEqual([["2027-03-05", 4]]);
  });

  it("leaves lunch out of the minutes between two moments", () => {
    expect(workMinutesBetween(cal, "2027-03-01T08:00", "2027-03-01T17:00")).toBe(480);
    expect(workMinutesBetween(cal, "2027-03-01T11:00", "2027-03-01T14:00")).toBe(120);
    expect(workMinutesBetween(cal, "2027-03-01T12:15", "2027-03-01T12:45")).toBe(0);
    // A whole week from midnight to midnight: 4 × 8 + 4.
    expect(workMinutesBetween(cal, "2027-03-01", "2027-03-08")).toBe(36 * 60);
    expect(workMinutesBetween(cal, "2027-03-08", "2027-03-01")).toBe(-36 * 60);
    expect(workMinutesBetween(cal, "2027-03-05T10:00", "2027-03-08T09:00")).toBe(180);
  });

  it("adds working minutes across lunch, the half day and the weekend", () => {
    expect(addWorkMinutes(cal, "2027-03-01T08:00", 240)).toBe("2027-03-01T12:00");
    expect(addWorkMinutes(cal, "2027-03-01T08:00", 300)).toBe("2027-03-01T14:00");
    expect(addWorkMinutes(cal, "2027-03-01T08:00", 480)).toBe("2027-03-01T17:00");
    expect(addWorkMinutes(cal, "2027-03-05T08:00", 300)).toBe("2027-03-08T09:00");
    expect(addWorkMinutes(cal, "2027-03-01T12:30", 30)).toBe("2027-03-01T13:30");
    expect(addWorkMinutes(cal, "2027-03-01T08:00", 0)).toBe("2027-03-01T08:00");
  });

  it("goes back over lunch and the weekend", () => {
    expect(addWorkMinutes(cal, "2027-03-01T14:00", -120)).toBe("2027-03-01T11:00");
    expect(addWorkMinutes(cal, "2027-03-08T09:00", -120)).toBe("2027-03-05T11:00");
    expect(addWorkMinutes(cal, "2027-03-08", -60)).toBe("2027-03-05T11:00");
  });

  it("round-trips: adding the minutes between two moments lands on the second", () => {
    const from = "2027-03-02T09:30";
    for (const to of ["2027-03-02T15:45", "2027-03-05T11:00", "2027-03-09T13:30"]) {
      expect(addWorkMinutes(cal, from, workMinutesBetween(cal, from, to))).toBe(to);
    }
  });
});

describe("night shifts", () => {
  const cal = row(NIGHT);

  it("works the pieces either side of midnight", () => {
    expect(calendarHoursOn(cal)!("2027-03-01")).toBe(2);
    expect(calendarHoursOn(cal)!("2027-03-02")).toBe(8);
    expect(calendarHoursOn(cal)!("2027-03-06")).toBe(6);
    expect(isWorkingDay("2027-03-06", cal)).toBe(true);
    expect(isWorkingDay("2027-03-07", cal)).toBe(false);
  });

  it("counts a shift that crosses midnight as one stretch of work", () => {
    expect(workMinutesBetween(cal, "2027-03-01T22:00", "2027-03-02T06:00")).toBe(480);
    expect(workMinutesBetween(cal, "2027-03-01T23:00", "2027-03-02T01:00")).toBe(120);
    expect(addWorkMinutes(cal, "2027-03-01T22:00", 240)).toBe("2027-03-02T02:00");
    expect(addWorkMinutes(cal, "2027-03-01T22:00", 480)).toBe("2027-03-02T06:00");
    // Friday night's shift ends Saturday 06:00; the next starts Monday 22:00.
    expect(addWorkMinutes(cal, "2027-03-05T22:00", 540)).toBe("2027-03-08T23:00");
    expect(addWorkMinutes(cal, "2027-03-02T02:00", -240)).toBe("2027-03-01T22:00");
  });

  it("reads a piece ending at 24:00 as the next day's midnight", () => {
    expect(addWorkMinutes(cal, "2027-03-01T22:00", 120)).toBe("2027-03-02T00:00");
    expect(workMinutesBetween(cal, "2027-03-01T22:00", "2027-03-01T24:00")).toBe(120);
  });
});

describe("exceptions", () => {
  const cal = row(OFFICE, {
    exceptions: [
      { date: "2027-03-17", name: "Holiday", working: false },
      { date: "2027-03-18", name: "Half day", working: true, times: [{ from: "08:00", to: "12:00" }] },
      { date: "2027-03-20", name: "Pour", working: true, times: [{ from: "06:00", to: "11:00" }] },
      { date: "2027-03-21", name: "Catch-up", working: true },
      { date: "2027-03-19", name: "Normal", working: true },
    ],
  });

  it("uses the exception's own hours, else the weekday's, else a standard day", () => {
    expect(workMinutesOnDay(cal, "2027-03-17")).toBe(0);
    expect(workMinutesOnDay(cal, "2027-03-18")).toBe(240);
    expect(workMinutesOnDay(cal, "2027-03-20")).toBe(300);
    // A worked Sunday with no hours given: a standard day (8 h).
    expect(dayRanges(cal, "2027-03-21")).toEqual(standardDayRanges(8));
    // A working exception on a Friday keeps Friday's half day.
    expect(workMinutesOnDay(cal, "2027-03-19")).toBe(240);
    expect(isWorkingDay("2027-03-17", cal)).toBe(false);
    expect(isWorkingDay("2027-03-20", cal)).toBe(true);
  });

  it("skips a holiday and works a special Saturday on the clock", () => {
    expect(addWorkMinutes(cal, "2027-03-16T13:00", 300)).toBe("2027-03-18T09:00");
    expect(workMinutesBetween(cal, "2027-03-15", "2027-03-22")).toBe((8 + 8 + 0 + 4 + 4 + 5 + 8) * 60);
  });

  it("drops times on a non-working exception", () => {
    const off = row(OFFICE, {
      exceptions: [{ date: "2027-03-02", name: "Shut", working: false, times: [{ from: "08:00", to: "12:00" }] }],
    });
    expect(off.exceptions[0]).toEqual({ date: "2027-03-02", working: false });
    expect(workMinutesOnDay(off, "2027-03-02")).toBe(0);
  });
});

describe("calendars without working times", () => {
  it("read as Project's standard day on the clock", () => {
    expect(standardDayRanges(8)).toEqual(LUNCH);
    expect(standardDayRanges(4)).toEqual([{ from: "08:00", to: "12:00" }]);
    expect(standardDayRanges(10)).toEqual([
      { from: "08:00", to: "12:00" },
      { from: "13:00", to: "19:00" },
    ]);
    expect(standardDayRanges(24)).toEqual([{ from: "00:00", to: "24:00" }]);
    // No calendar: Monday–Friday less T&T holidays, 8 h.
    expect(workMinutesBetween(null, "2027-03-01", "2027-03-08")).toBe(40 * 60);
    expect(addWorkMinutes(null, "2027-03-05T16:00", 120)).toBe("2027-03-08T09:00");
    expect(workMinutesOnDay(null, "2027-12-25")).toBe(0);
  });

  it("take the shorter day when two calendars must both be worked", () => {
    const office = row(OFFICE);
    const hoursOn = bothCalendarsHoursOn(office, { weekdays: [false, true, true, true, true, true, true], exceptions: [] }, 8)!;
    expect(["2027-03-04", "2027-03-05", "2027-03-06"].map(hoursOn)).toEqual([8, 4, 0]);
    expect(bothCalendarsHoursOn(null, null, 8)).toBeNull();
  });
});

describe("presets", () => {
  it("are the four the editor offers, each a valid week", () => {
    expect(WORKING_TIMES_PRESETS.map((p) => p.label)).toEqual([
      "Office 8–5 with lunch",
      "Site 7–4",
      "Two shifts",
      "24 hours",
    ]);
    for (const p of WORKING_TIMES_PRESETS) {
      expect(normalizeWeekTimes(p.times)).toEqual(p.times);
      for (const day of p.times) expect(rangesError(day)).toBeNull();
    }
    const cal = row(WORKING_TIMES_PRESETS.find((p) => p.key === "24_hours")!.times);
    expect(addWorkMinutes(cal, "2027-03-06T20:00", 600)).toBe("2027-03-07T06:00");
  });
});
