import { describe, expect, it } from "vitest";

import { autoSchedule, linkWarnings, type AutoTask } from "@/lib/schedule/auto-schedule";
import { computeCpm, cpmLinks, cpmTaskDuration } from "@/lib/schedule/cpm";
import {
  barFractions,
  finishAfter,
  finishOffset,
  formatDuration,
  formatLag,
  fromWorkOffset,
  linkLagDays,
  momentLabel,
  parseDuration,
  parseLag,
  placeOffsets,
  spanWorkDays,
  spanWorkMinutes,
  startBefore,
  storedFinishTime,
  storedStartTime,
  toWorkOffset,
  workClock,
} from "@/lib/schedule/part-day";
import { toTimedWorkCalendar, type TimedWorkCalendar } from "@/lib/schedule/working-time";

const MON = "2027-03-01";

/** Mon–Fri 08:00–12:00, 13:00–17:00, with a half-day Friday 08:00–12:00. */
const HALF_FRIDAY: TimedWorkCalendar = toTimedWorkCalendar({
  weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: day >= 1 && day <= 5 })),
  exceptions: [],
  hours_per_day: 8,
  working_times: [
    [],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }],
    [],
  ],
});

describe("work offsets", () => {
  const clock = workClock(MON, null, 8);

  it("keeps whole days whole", () => {
    expect(toWorkOffset(MON, null, clock)).toBe(0);
    expect(toWorkOffset("2027-03-03", null, clock)).toBe(2);
    // A Saturday counts as Monday's start.
    expect(toWorkOffset("2027-03-06", null, clock)).toBe(5);
    expect(fromWorkOffset(2, clock, "start")).toEqual({ date: "2027-03-03", time: null });
    expect(fromWorkOffset(2, clock, "finish")).toEqual({ date: "2027-03-02", time: null });
  });

  it("counts a time as the share of the day's working minutes before it", () => {
    // Standard day without working times: 08:00–12:00, 13:00–17:00.
    expect(toWorkOffset(MON, "12:00", clock)).toBe(0.5);
    expect(toWorkOffset(MON, "12:30", clock)).toBe(0.5);
    expect(toWorkOffset(MON, "13:00", clock)).toBe(0.5);
    expect(toWorkOffset(MON, "15:00", clock)).toBe(0.75);
    expect(toWorkOffset(MON, "07:00", clock)).toBe(0);
    expect(toWorkOffset(MON, "18:00", clock)).toBe(1);
  });

  it("starts on the next working minute and finishes when the work is done", () => {
    expect(fromWorkOffset(0.5, clock, "start")).toEqual({ date: MON, time: "13:00" });
    expect(fromWorkOffset(0.5, clock, "finish")).toEqual({ date: MON, time: "12:00" });
    expect(fromWorkOffset(1.75, clock, "start")).toEqual({ date: "2027-03-02", time: "15:00" });
  });

  it("round-trips every quarter hour of a day", () => {
    for (let m = 8 * 60; m <= 17 * 60; m += 15) {
      const time = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      const off = toWorkOffset(MON, time, clock);
      const back = fromWorkOffset(off, clock, "finish");
      expect(finishOffset(back.date, back.time, clock)).toBeCloseTo(off, 9);
      const start = fromWorkOffset(off, clock, "start");
      expect(toWorkOffset(start.date, start.time, clock)).toBeCloseTo(off, 9);
    }
  });

  it("keeps a part-day task's working minutes when it moves", () => {
    // 4 h from Monday 13:00 finishes at 17:00.
    expect(fromWorkOffset(finishAfter(clock, 0.5, 240), clock, "finish")).toEqual({ date: MON, time: null });
    // 6 h from Monday 13:00: Tuesday 10:00.
    expect(fromWorkOffset(finishAfter(clock, 0.5, 360), clock, "finish")).toEqual({ date: "2027-03-02", time: "10:00" });
    // Back 6 h from Tuesday 10:00: Monday 13:00.
    expect(startBefore(clock, toWorkOffset("2027-03-02", "10:00", clock), 360)).toBe(0.5);
  });

  it("is 4 hours on a half-day Friday, not half of it", () => {
    const fri = workClock(MON, HALF_FRIDAY);
    const start = toWorkOffset("2027-03-05", null, fri);
    const end = finishAfter(fri, start, 240);
    expect(end).toBe(start + 1);
    expect(placeOffsets(fri, start, end)).toEqual({ start: "2027-03-05", finish: "2027-03-05", start_time: null, end_time: null });
    // 6 h from Friday's start runs into Monday 10:00.
    const six = placeOffsets(fri, start, finishAfter(fri, start, 360));
    expect(six).toEqual({ start: "2027-03-05", finish: "2027-03-08", start_time: null, end_time: "10:00" });
  });

  it("stores a time only when it is not the day's boundary", () => {
    expect(storedStartTime(null, MON, "08:00", 8)).toBeNull();
    expect(storedStartTime(null, MON, "13:00", 8)).toBe("13:00");
    expect(storedFinishTime(null, MON, "17:00", 8)).toBeNull();
    expect(storedFinishTime(null, MON, "12:00", 8)).toBe("12:00");
    expect(storedStartTime(null, "2027-03-06", "13:00", 8)).toBeNull();
  });

  it("measures a task span in days and minutes", () => {
    const t = { start: MON, finish: MON, start_time: null, end_time: "12:00" };
    expect(spanWorkDays(t, clock)).toBe(0.5);
    expect(spanWorkMinutes(t, clock)).toBe(240);
    expect(spanWorkDays({ start: MON, finish: "2027-03-05" }, clock)).toBe(5);
    expect(cpmTaskDuration({ start_date: MON, end_date: MON, end_time: "12:00" }, null, 8)).toBe(0.5);
    expect(cpmTaskDuration({ start_date: MON, end_date: "2027-03-05" }, null)).toBe(4);
  });
});

describe("durations, lags and labels", () => {
  it("reads 4h and 1.5d", () => {
    expect(parseDuration("4h", 8)).toEqual({ days: 0.5, hours: 4, unit: "h" });
    expect(parseDuration("1.5d", 8)).toEqual({ days: 1.5, hours: 12, unit: "d" });
    expect(parseDuration("3", 10)).toEqual({ days: 3, hours: 30, unit: "d" });
    expect(parseDuration("2 hours", 8)?.days).toBe(0.25);
    expect(parseDuration("soon", 8)).toBeNull();
  });

  it("writes whole days as before and part days in hours", () => {
    expect(formatDuration(3)).toBe("3 days");
    expect(formatDuration(1)).toBe("1 day");
    expect(formatDuration(0.5, 8)).toBe("4h");
    expect(formatDuration(1.5, 8)).toBe("1.5d");
  });

  it("keeps hour lags exactly and shows them as hours", () => {
    const lag = parseLag("4h", 8)!;
    expect(lag).toEqual({ lag_days: 1, lag_unit: "h", lag_hours: 4 });
    expect(linkLagDays(lag, 8)).toBe(0.5);
    expect(linkLagDays(lag, 10)).toBe(0.4);
    expect(formatLag(lag)).toBe("+4h");
    expect(parseLag("2", 8)).toEqual({ lag_days: 2, lag_unit: null, lag_hours: null });
    expect(formatLag({ lag_days: -2 })).toBe("−2d");
    expect(cpmLinks([{ depends_on_task_id: "a", type: "FS", lag_days: 1, lag_unit: "h", lag_hours: 4 }])).toEqual([
      { id: "a", type: "FS", lag: 0.5, hours: 4 },
    ]);
    expect(cpmLinks([{ depends_on_task_id: "a", type: "FS", lag_days: 2 }])).toEqual([{ id: "a", type: "FS", lag: 2 }]);
  });

  it("labels moments with the time only when set", () => {
    expect(momentLabel("2026-12-07", "13:00")).toBe("Mon 7 Dec 13:00");
    expect(momentLabel("2026-12-07", null)).toBe("Mon 7 Dec");
    expect(momentLabel("2026-12-07", "13:00", { year: true })).toBe("Mon 7 Dec 2026 13:00");
  });

  it("places bars inside their days", () => {
    const half = { start: MON, finish: MON, start_time: null, end_time: "12:00" };
    expect(barFractions(half, "work", null, 8)).toEqual({ start: 0, end: 0.5 });
    expect(barFractions(half, "clock", null, 8)).toEqual({ start: 8 / 24, end: 12 / 24 });
    expect(barFractions({ start: MON, finish: MON }, "work", null, 8)).toEqual({ start: 0, end: 1 });
  });
});

describe("cpm with part days", () => {
  it("lets a 4 h task take half a day", () => {
    const r = computeCpm([
      { id: "a", duration_days: 0.5 },
      { id: "b", duration_days: 1, links: [{ id: "a" }] },
    ]);
    expect(r.find((x) => x.id === "b")).toMatchObject({ es: 0.5, ef: 1.5 });
  });
});

describe("automatic scheduling with part days", () => {
  const task = (t: Partial<AutoTask> & { id: string }): AutoTask => ({
    title: t.id,
    start: MON,
    finish: MON,
    schedule_mode: "auto",
    hoursPerDay: 8,
    ...t,
  });

  it("starts a successor after a 4 h task, mid-day", () => {
    const res = autoSchedule({
      tasks: [
        task({ id: "a", end_time: "12:00", schedule_mode: "manual" }),
        task({ id: "b", start: "2027-03-08", finish: "2027-03-08", links: [{ id: "a" }] }),
      ],
      projectStart: MON,
    });
    expect(res.dates.b).toEqual({ start: MON, finish: "2027-03-02", start_time: "13:00", end_time: "12:00" });
    expect(res.moves[0]!.reason).toBe("Moved 4.5 working days earlier: 'a' finishes Mon 1 Mar 2027 12:00");
  });

  it("moves an automatic successor by a 4 h lag", () => {
    const res = autoSchedule({
      tasks: [
        task({ id: "a", schedule_mode: "manual" }),
        task({ id: "b", start: "2027-03-02", finish: "2027-03-02", end_time: "12:00", links: [{ id: "a", lag: 0.5, hours: 4 }] }),
      ],
      projectStart: MON,
    });
    // a ends Monday 17:00; + 4 h = Tuesday 12:00; b (4 h) runs 13:00–17:00,
    // 4 working hours later than it was.
    expect(res.dates.b).toEqual({ start: "2027-03-02", finish: "2027-03-02", start_time: "13:00" });
    expect(res.moves[0]).toMatchObject({ startDays: 0.5, startHours: 4 });
    expect(res.moves[0]!.reason).toBe("Moved 4 hours later: 'a' finishes Mon 1 Mar 2027 (+4 hours lag)");
  });

  it("keeps whole-day lags whole", () => {
    const res = autoSchedule({
      tasks: [
        task({ id: "a", schedule_mode: "manual" }),
        task({ id: "b", start: "2027-03-08", finish: "2027-03-08", links: [{ id: "a", lag: 1.5 }] }),
      ],
      projectStart: MON,
    });
    expect(res.dates.b).toEqual({ start: "2027-03-03", finish: "2027-03-03" });
  });

  it("warns in hours when a manual task starts too early", () => {
    const w = linkWarnings({
      tasks: [
        task({ id: "a", schedule_mode: "manual", end_time: "12:00" }),
        task({ id: "b", schedule_mode: "manual", end_time: "10:00", links: [{ id: "a" }] }),
      ],
      projectStart: MON,
    });
    expect(w.b!.warnings[0]!.text).toBe("Starts 4 hours before 'a' finishes");
    expect(w.b).toMatchObject({ start: MON, finish: MON, start_time: "13:00", end_time: "15:00" });
  });

  it("resumes a part-day task under way at the status time", () => {
    const res = autoSchedule({
      tasks: [task({ id: "a", end_time: "12:00", status: "in_progress", progress: 50 })],
      projectStart: MON,
      statusDate: `${MON}T15:00`,
      resumeRemaining: true,
    });
    // 2 h left from 15:00: 17:00.
    expect(res.dates.a).toEqual({ start: MON, finish: MON });
  });

  it("leaves a part-day task's work left alone unless asked (1.51)", () => {
    const res = autoSchedule({
      tasks: [task({ id: "a", end_time: "12:00", status: "in_progress", progress: 50 })],
      projectStart: MON,
      statusDate: `${MON}T15:00`,
    });
    expect(res.moves).toEqual([]);
  });
});
