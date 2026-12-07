import { describe, expect, it } from "vitest";

import {
  autoSchedule,
  effectiveScheduleMode,
  linkWarnings,
  type AutoTask,
} from "@/lib/schedule/auto-schedule";
import { computeCpm } from "@/lib/schedule/cpm";
import { workingDayAxis, type WorkCalendar } from "@/lib/working-days";

// Mon 7 Dec 2026 is a Monday. No holidays on these calendars.
const MON_FRI: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [],
};
const MON_SAT: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, true],
  exceptions: [],
};

function task(id: string, start: string, finish: string, extra: Partial<AutoTask> = {}): AutoTask {
  return {
    id,
    title: id,
    start,
    finish,
    schedule_mode: "auto",
    calendar: MON_FRI,
    status: "todo",
    progress: 0,
    ...extra,
  };
}

const fs = (id: string, lag = 0) => ({ id, type: "FS" as const, lag });

function datesOf(tasks: AutoTask[], extra: Partial<Parameters<typeof autoSchedule>[0]> = {}) {
  return autoSchedule({ tasks, projectStart: "2026-12-07", ...extra });
}

describe("auto-schedule: links and lags", () => {
  it("FS puts the successor on the next working day, over the weekend", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-11"), // Mon–Fri, 5 days
      task("B", "2026-12-07", "2026-12-08", { links: [fs("A")] }), // 2 days
    ]);
    expect(r.dates.B).toEqual({ start: "2026-12-14", finish: "2026-12-15" });
    const move = r.moves.find((m) => m.taskId === "B")!;
    expect(move.startDays).toBe(5);
    expect(move.reason).toBe("Moved 5 working days later: 'A' finishes Fri 11 Dec 2026");
  });

  it("FS lag and lead count working days", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-09"), // Mon–Wed
      task("B", "2026-12-07", "2026-12-07", { links: [fs("A", 2)] }),
      task("C", "2026-12-07", "2026-12-07", { links: [fs("A", -1)] }),
    ]);
    // Wed + 1 = Thu; +2 lag = Mon 14.
    expect(r.dates.B!.start).toBe("2026-12-14");
    // One day lead: Wed.
    expect(r.dates.C!.start).toBe("2026-12-09");
    expect(r.moves.find((m) => m.taskId === "B")!.reason).toContain("(+2 days lag)");
  });

  it("SS, FF and SF with lags", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-11"), // Mon–Fri
      task("SS", "2026-12-07", "2026-12-08", { links: [{ id: "A", type: "SS", lag: 2 }] }),
      task("FF", "2026-12-07", "2026-12-08", { links: [{ id: "A", type: "FF", lag: 1 }] }),
      task("SF", "2026-12-21", "2026-12-22", { links: [{ id: "A", type: "SF", lag: 3 }] }),
    ]);
    // SS+2: Wed 9.
    expect(r.dates.SS).toEqual({ start: "2026-12-09", finish: "2026-12-10" });
    // FF+1: finishes Mon 14 (one working day after Fri), 2 days long.
    expect(r.dates.FF).toEqual({ start: "2026-12-11", finish: "2026-12-14" });
    // SF+3: finishes before Thu 10 (A start + 3) → finish Wed 9.
    expect(r.dates.SF).toEqual({ start: "2026-12-08", finish: "2026-12-09" });
  });

  it("agrees with computeCpm on one calendar", () => {
    const tasks = [
      task("A", "2026-12-07", "2026-12-09"),
      task("B", "2026-12-07", "2026-12-10", { links: [fs("A", 1)] }),
      task("C", "2026-12-07", "2026-12-08", { links: [{ id: "A", type: "SS", lag: 1 }] }),
      task("D", "2026-12-07", "2026-12-11", { links: [fs("B"), { id: "C", type: "FF", lag: 2 }] }),
    ];
    const r = datesOf(tasks);
    const axis = workingDayAxis("2026-12-07", MON_FRI);
    const cpm = computeCpm(
      tasks.map((t) => ({
        id: t.id,
        duration_days: { A: 3, B: 4, C: 2, D: 5 }[t.id]!,
        links: t.links,
      }))
    );
    for (const c of cpm) {
      expect(r.dates[c.id]).toEqual({ start: axis.at(c.es), finish: axis.at(c.ef - 1) });
    }
  });

  it("counts a successor's lag and duration on its own calendar", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-10"), // Mon–Thu
      task("B", "2026-12-07", "2026-12-08", { calendar: MON_SAT, links: [fs("A", 1)] }),
    ]);
    // Next day Fri; +1 lag on a six-day week = Sat; two days = Sat, Mon.
    expect(r.dates.B).toEqual({ start: "2026-12-12", finish: "2026-12-14" });
  });

  it("a summary's links bind its leaves, and a summary predecessor counts from its last finish", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-08"),
      { ...task("S", "2026-12-07", "2026-12-07"), links: [fs("A")] },
      task("S1", "2026-12-07", "2026-12-07", { parent_id: "S" }),
      task("S2", "2026-12-07", "2026-12-09", { parent_id: "S" }),
      task("B", "2026-12-07", "2026-12-07", { links: [fs("S")] }),
    ]);
    expect(r.dates.S1!.start).toBe("2026-12-09");
    expect(r.dates.S2).toEqual({ start: "2026-12-09", finish: "2026-12-11" });
    // Summaries themselves are not moved.
    expect(r.dates.S).toBeUndefined();
    expect(r.dates.B!.start).toBe("2026-12-14");
  });

  it("a milestone after a finish sits on that day; its successor starts the next", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-11"),
      task("M", "2026-12-07", "2026-12-07", { milestone: true, links: [fs("A")] }),
      task("B", "2026-12-07", "2026-12-07", { links: [fs("M")] }),
    ]);
    expect(r.dates.M).toEqual({ start: "2026-12-11", finish: "2026-12-11" });
    expect(r.dates.B!.start).toBe("2026-12-14");
    expect(r.moves.find((m) => m.taskId === "B")!.reason).toContain("'M' is now on Fri 11 Dec 2026");
  });
});

describe("auto-schedule: constraints", () => {
  const base = () => task("A", "2026-12-07", "2026-12-08");

  it("start no earlier than holds a task past its links", () => {
    const r = datesOf([
      base(),
      task("B", "2026-12-07", "2026-12-07", {
        links: [fs("A")],
        constraint_type: "SNET",
        constraint_date: "2026-12-14",
      }),
    ]);
    expect(r.dates.B!.start).toBe("2026-12-14");
    expect(r.moves.find((m) => m.taskId === "B")!.reason).toBe(
      "Moved 5 working days later: Start no earlier than Mon 14 Dec 2026"
    );
  });

  it("must start on and must finish on win over links", () => {
    const r = datesOf([
      base(),
      task("MSO", "2026-12-14", "2026-12-15", { links: [fs("A")], constraint_type: "MSO", constraint_date: "2026-12-08" }),
      task("MFO", "2026-12-14", "2026-12-15", { constraint_type: "MFO", constraint_date: "2026-12-11" }),
    ]);
    expect(r.dates.MSO).toEqual({ start: "2026-12-08", finish: "2026-12-09" });
    expect(r.dates.MFO).toEqual({ start: "2026-12-10", finish: "2026-12-11" });
  });

  it("finish no earlier than and no later than", () => {
    const r = datesOf([
      task("FNET", "2026-12-07", "2026-12-08", { constraint_type: "FNET", constraint_date: "2026-12-16" }),
      task("FNLT", "2026-12-07", "2026-12-08", { links: [fs("FNET")], constraint_type: "FNLT", constraint_date: "2026-12-11" }),
    ]);
    expect(r.dates.FNET).toEqual({ start: "2026-12-15", finish: "2026-12-16" });
    // Honoured over its link, as Project does; the link is reported broken.
    expect(r.dates.FNLT).toEqual({ start: "2026-12-10", finish: "2026-12-11" });
    const warn = linkWarnings({
      tasks: [
        task("FNET", "2026-12-15", "2026-12-16", { constraint_type: "FNET", constraint_date: "2026-12-16" }),
        task("FNLT", "2026-12-10", "2026-12-11", { links: [fs("FNET")], constraint_type: "FNLT", constraint_date: "2026-12-11" }),
      ],
      projectStart: "2026-12-07",
    });
    expect(warn.FNLT!.fixable).toBe(false);
  });

  it("as late as possible moves up to its successor, not past the finish", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-11"), // 5 days
      task("L", "2026-12-07", "2026-12-08", { constraint_type: "ALAP" }), // 2 days, no successor
      task("L2", "2026-12-07", "2026-12-07", { constraint_type: "ALAP" }),
      task("B", "2026-12-07", "2026-12-07", { links: [fs("L2"), fs("A")] }),
    ]);
    // L: finishes with the project (B on Mon 14).
    expect(r.dates.L).toEqual({ start: "2026-12-11", finish: "2026-12-14" });
    // L2 right before B.
    expect(r.dates.L2).toEqual({ start: "2026-12-11", finish: "2026-12-11" });
    expect(r.dates.B!.start).toBe("2026-12-14");
    expect(r.moves.find((m) => m.taskId === "L2")!.reason).toContain("as late as possible: 'B' starts Mon 14 Dec 2026");
  });
});

describe("auto-schedule: fixed points", () => {
  it("manual predecessors keep their dates and drive automatic successors", () => {
    const r = datesOf([
      task("M", "2026-12-14", "2026-12-15", { schedule_mode: "manual" }),
      task("N", "2026-12-14", "2026-12-15", { schedule_mode: null }),
      task("B", "2026-12-07", "2026-12-07", { links: [fs("M")] }),
    ]);
    expect(r.dates.M).toEqual({ start: "2026-12-14", finish: "2026-12-15" });
    expect(r.moves.map((m) => m.taskId)).toEqual(["B"]);
    expect(r.dates.B!.start).toBe("2026-12-16");
  });

  it("locked, finished and cancelled automatic tasks never move", () => {
    const r = datesOf([
      task("A", "2026-12-14", "2026-12-18"),
      task("L", "2026-12-07", "2026-12-07", { links: [fs("A")], date_locked: true }),
      task("D", "2026-12-07", "2026-12-07", { links: [fs("A")], status: "done", progress: 100 }),
      task("F", "2026-12-07", "2026-12-07", { links: [fs("A")], actual_finish: "2026-12-07" }),
      task("X", "2026-12-07", "2026-12-07", { links: [fs("A")], status: "cancelled" }),
    ]);
    expect(r.moves.map((m) => m.taskId)).toEqual(["A"]);
    for (const id of ["L", "D", "F", "X"]) {
      expect(r.dates[id]).toEqual({ start: "2026-12-07", finish: "2026-12-07" });
    }
  });

  it("a cancelled predecessor no longer holds its successor", () => {
    const r = datesOf([
      task("X", "2026-12-07", "2026-12-11", { status: "cancelled", schedule_mode: "manual" }),
      task("B", "2026-12-14", "2026-12-14", { links: [fs("X")] }),
    ]);
    expect(r.dates.B!.start).toBe("2026-12-07");
  });

  it("a task under way keeps its start; only late remaining work moves the finish", () => {
    const tasks = [
      task("P", "2026-12-14", "2026-12-18"),
      // 5 days from Mon 7, 40 % done; status date Thu 10 → 3 days left from Thu.
      task("U", "2026-12-07", "2026-12-11", { links: [fs("P")], status: "in_progress", progress: 40 }),
      // Started on Tue 8 by its actual start.
      task("V", "2026-12-07", "2026-12-08", { actual_start: "2026-12-08", progress: 50 }),
    ];
    const onTime = datesOf(tasks, { statusDate: "2026-12-09", resumeRemaining: true });
    // Thu 10 is where it resumes anyway (3 of 5 days done by Wed) → no move.
    expect(onTime.dates.U).toEqual({ start: "2026-12-07", finish: "2026-12-11" });
    const late = datesOf(tasks, { statusDate: "2026-12-10", resumeRemaining: true });
    // 3 days left from Thu 10: Thu, Fri, Mon 14. The start never moves.
    expect(late.dates.U).toEqual({ start: "2026-12-07", finish: "2026-12-14" });
    expect(late.moves.find((m) => m.taskId === "U")!.reason).toBe(
      "Finish moved 1 working day later: 3 working days of work left from the status date, Thu 10 Dec 2026"
    );
    // The actual start sets the start; the duration is kept.
    expect(late.dates.V).toEqual({ start: "2026-12-08", finish: "2026-12-10" });
  });

  it("an ordinary pass never moves work left to the status date (1.51)", () => {
    // Way behind: due Fri 11 Dec, 40 % done, status date in January.
    const tasks = [
      task("U", "2026-12-07", "2026-12-11", { status: "in_progress", progress: 40 }),
      task("S", "2026-12-14", "2026-12-15", { links: [fs("U")] }),
    ];
    const ordinary = datesOf(tasks, { statusDate: "2027-01-11" });
    expect(ordinary.dates.U).toEqual({ start: "2026-12-07", finish: "2026-12-11" });
    expect(ordinary.dates.S).toEqual({ start: "2026-12-14", finish: "2026-12-15" });
    expect(ordinary.moves).toEqual([]);
    // Update Project's reschedule moves the work left and its successor follows.
    const update = datesOf(tasks, { statusDate: "2027-01-11", resumeRemaining: true });
    expect(update.dates.U!.finish > "2027-01-11").toBe(true);
    expect(update.dates.S!.start > update.dates.U!.finish).toBe(true);
    expect(update.moves.find((m) => m.taskId === "U")!.driver.kind).toBe("remaining");
  });

  it("tasks with no start are left where they are and reported", () => {
    const r = datesOf([task("A", "2026-12-07", "2026-12-08"), { ...task("U", "", ""), start: null, finish: null }]);
    expect(r.skipped).toEqual([{ taskId: "U", title: "U", why: "has no start date" }]);
  });
});

describe("auto-schedule: moves both ways", () => {
  it("moves a successor earlier when its predecessor gets shorter", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-08"), // now 2 days (was 5)
      task("B", "2026-12-14", "2026-12-15", { links: [fs("A")] }),
    ]);
    expect(r.dates.B).toEqual({ start: "2026-12-09", finish: "2026-12-10" });
    const m = r.moves.find((x) => x.taskId === "B")!;
    expect(m.startDays).toBe(-3);
    expect(m.reason).toBe("Moved 3 working days earlier: 'A' finishes Tue 8 Dec 2026");
  });

  it("an unlinked task starts with the project", () => {
    const r = datesOf([task("A", "2026-12-16", "2026-12-17")]);
    expect(r.dates.A).toEqual({ start: "2026-12-07", finish: "2026-12-08" });
    expect(r.moves[0]!.reason).toBe(
      "Moved 7 working days earlier: nothing comes before it, so it starts with the project on Mon 7 Dec 2026"
    );
  });

  it("keeps working days when a stored date sits on a weekend", () => {
    const r = datesOf([task("A", "2026-12-07", "2026-12-13")]); // Mon–Sun = 5 working days
    expect(r.dates.A).toEqual({ start: "2026-12-07", finish: "2026-12-11" });
    expect(r.moves[0]!.reason).toBe("Finish moved 1 working day earlier: it takes 5 working days on its calendar");
  });

  it("reports the project finish change", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-11"),
      task("B", "2026-12-07", "2026-12-08", { links: [fs("A")] }),
    ]);
    expect(r.finish).toEqual({ before: "2026-12-11", after: "2026-12-15", days: 2 });
  });
});

describe("auto-schedule: levelling delay and holds", () => {
  it("adds the levelling delay after links", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-08"),
      task("B", "2026-12-09", "2026-12-09", { links: [fs("A")], leveling_delay: 3 }),
    ]);
    expect(r.dates.B!.start).toBe("2026-12-14");
    expect(r.moves[0]!.reason).toBe(
      "Moved 3 working days later: 'A' finishes Tue 8 Dec 2026; levelling delay 3 working days"
    );
  });

  it("works out the delay that holds a levelled start", () => {
    const r = datesOf(
      [task("A", "2026-12-07", "2026-12-08"), task("B", "2026-12-14", "2026-12-14", { links: [fs("A")] })],
      { holds: { starts: { B: "2026-12-14" }, as: "delay" } }
    );
    expect(r.holds.B).toEqual({ leveling_delay: 3 });
    expect(r.moves).toEqual([]);
  });

  it("holds a start by hand with Start No Earlier Than, never before its links", () => {
    const r = datesOf(
      [
        task("A", "2026-12-07", "2026-12-08"),
        task("B", "2026-12-09", "2026-12-09", { links: [fs("A")], leveling_delay: 2 }),
        task("C", "2026-12-09", "2026-12-09", { links: [fs("A")] }),
      ],
      { holds: { starts: { B: "2026-12-11", C: "2026-12-07" }, as: "snet" } }
    );
    expect(r.holds.B).toEqual({ constraint_date: "2026-12-11" });
    expect(r.dates.B!.start).toBe("2026-12-11");
    // Before its link: the link wins.
    expect(r.dates.C!.start).toBe("2026-12-09");
  });
});

describe("auto-schedule: loops and determinism", () => {
  it("reports a loop and leaves its tasks where they are", () => {
    const r = datesOf([
      task("A", "2026-12-07", "2026-12-08", { links: [fs("C")] }),
      task("B", "2026-12-14", "2026-12-15", { links: [fs("A")] }),
      task("C", "2026-12-21", "2026-12-22", { links: [fs("B")] }),
      task("D", "2026-12-07", "2026-12-07", { links: [fs("C")] }),
    ]);
    expect(r.loops).toEqual([{ ids: ["A", "B", "C"], titles: ["A", "B", "C"] }]);
    expect(r.dates.A).toEqual({ start: "2026-12-07", finish: "2026-12-08" });
    expect(r.dates.C).toEqual({ start: "2026-12-21", finish: "2026-12-22" });
    // What follows the loop is still scheduled.
    expect(r.dates.D!.start).toBe("2026-12-23");
    expect(r.skipped.map((s) => s.why)).toEqual([
      "is in a loop of links",
      "is in a loop of links",
      "is in a loop of links",
    ]);
  });

  it("gives the same result every run and in any input order", () => {
    const tasks = [
      task("A", "2026-12-07", "2026-12-09"),
      task("B", "2026-12-21", "2026-12-24", { links: [fs("A", 1)] }),
      task("C", "2026-12-07", "2026-12-08", { links: [{ id: "A", type: "SS", lag: 1 }], constraint_type: "ALAP" }),
      task("D", "2026-12-07", "2026-12-11", { links: [fs("B"), { id: "C", type: "FF", lag: 2 }], leveling_delay: 1 }),
      task("E", "2026-12-07", "2026-12-07", { links: [fs("D")], milestone: true }),
    ];
    const first = JSON.stringify(datesOf(tasks));
    expect(JSON.stringify(datesOf(tasks))).toBe(first);
    const reversed = datesOf([...tasks].reverse());
    expect(reversed.dates).toEqual(datesOf(tasks).dates);
    expect(reversed.moves).toEqual(datesOf(tasks).moves);
    expect(reversed.finish).toEqual(datesOf(tasks).finish);
  });

  it("is settled: applying its moves and running again moves nothing", () => {
    const tasks = [
      task("A", "2026-12-07", "2026-12-09"),
      task("B", "2026-12-21", "2026-12-24", { links: [fs("A", 1)] }),
      task("M", "2026-12-07", "2026-12-07", { milestone: true, links: [{ id: "A", type: "SS" }], constraint_type: "SNET", constraint_date: "2026-12-08" }),
      task("C", "2026-12-07", "2026-12-08", { links: [fs("M")], constraint_type: "ALAP" }),
      task("D", "2026-12-07", "2026-12-11", { links: [fs("B"), { id: "C", type: "FF", lag: 2 }], calendar: MON_SAT }),
    ];
    const first = datesOf(tasks);
    const applied = tasks.map((t) => ({ ...t, start: first.dates[t.id]!.start, finish: first.dates[t.id]!.finish }));
    expect(datesOf(applied).moves).toEqual([]);
  });
});

describe("broken links on manual tasks", () => {
  it("says how early a manual task starts and where Respect links puts it", () => {
    const warn = linkWarnings({
      tasks: [
        task("A", "2026-12-07", "2026-12-11", { title: "Pour slab L2", schedule_mode: "manual" } as Partial<AutoTask>),
        task("B", "2026-12-10", "2026-12-11", { schedule_mode: "manual", links: [fs("A")] }),
        task("C", "2026-12-14", "2026-12-14", { schedule_mode: "manual", links: [fs("A")] }),
      ],
    });
    expect(Object.keys(warn)).toEqual(["B"]);
    expect(warn.B!.warnings[0]!.text).toBe("Starts 2 days before 'Pour slab L2' finishes");
    expect(warn.B).toMatchObject({ start: "2026-12-14", finish: "2026-12-15", fixable: true });
  });

  it("leaves automatic tasks, tasks under way and finished tasks alone", () => {
    const warn = linkWarnings({
      tasks: [
        task("A", "2026-12-07", "2026-12-11", { schedule_mode: "manual" }),
        task("U", "2026-12-08", "2026-12-08", { schedule_mode: "manual", links: [fs("A")], progress: 10 }),
        task("D", "2026-12-08", "2026-12-08", { schedule_mode: "manual", links: [fs("A")], status: "done" }),
        task("B", "2026-12-14", "2026-12-14", { links: [fs("A")] }),
      ],
    });
    expect(warn).toEqual({});
  });
});

describe("schedule mode", () => {
  it("null is manual for a task and rolls up for a summary", () => {
    expect(effectiveScheduleMode({ schedule_mode: null })).toBe("manual");
    expect(effectiveScheduleMode({ schedule_mode: null }, true)).toBe("auto");
    expect(effectiveScheduleMode({ schedule_mode: "manual" }, true)).toBe("manual");
    expect(effectiveScheduleMode({ schedule_mode: "auto" })).toBe("auto");
  });
});
