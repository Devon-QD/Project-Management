import { describe, expect, it } from "vitest";

import {
  compareCanonicalToCpm,
  cpmWouldMove,
} from "@/modules/schedule/import/cpm-compare";
import { parseCsvSchedule } from "@/modules/schedule/import/csv-schedule";
import type {
  CanonicalCalendar,
  CanonicalSchedule,
  CanonicalTask,
} from "@/modules/schedule/import/types";

/** Mon–Fri, no holidays: the usual Microsoft Project "Standard" calendar. */
const STANDARD: CanonicalCalendar = {
  uid: 1,
  name: "Standard",
  isBase: true,
  hoursPerDay: 8,
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [],
};

type TaskInput = Partial<CanonicalTask> & {
  uid: number;
  start: string;
  finish: string;
};

function task(t: TaskInput): CanonicalTask {
  return {
    id: t.uid,
    name: `T${t.uid}`,
    notes: "",
    wbs: String(t.uid),
    outlineLevel: 1,
    percent: 0,
    priority: "medium",
    milestone: false,
    summary: false,
    calendarUid: null,
    predecessors: [],
    baselineStart: null,
    baselineFinish: null,
    constraintType: null,
    constraintDate: null,
    cost: null,
    customFields: {},
    ...t,
  } as CanonicalTask;
}

const fs = (uid: number) => ({ uid, type: "FS" as const, lagDays: 0 });

function schedule(tasks: CanonicalTask[]): CanonicalSchedule {
  const base = parseCsvSchedule("ID,Name,Start,Finish\n1,x,2026-02-02,2026-02-02");
  return {
    ...base,
    format: "msp_xml",
    projectCalendarUid: STANDARD.uid,
    calendars: [STANDARD],
    tasks,
  } as CanonicalSchedule;
}

function moved(parsed: CanonicalSchedule) {
  return compareCanonicalToCpm(parsed)
    .filter(cpmWouldMove)
    .map((d) => d.name);
}

// 2026-02-02 is a Monday.
describe("compareCanonicalToCpm", () => {
  it("flags a successor whose file start is earlier than CPM", () => {
    const parsed = parseCsvSchedule(
      [
        "ID,Name,Start,Finish,Predecessors",
        "1,Mobilise,2026-02-02,2026-02-06,",
        "2,Piling,2026-02-02,2026-02-10,1FS",
      ].join("\n")
    );
    const deltas = compareCanonicalToCpm(parsed);
    const pile = deltas.find((d) => d.name === "Piling")!;
    expect(cpmWouldMove(pile)).toBe(true);
    expect(pile.startShiftDays).toBeGreaterThan(0);
  });

  it("does not flag a back-to-back chain that crosses weekends", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-06" }),
      task({ uid: 2, start: "2026-02-09", finish: "2026-02-13", predecessors: [fs(1)] }),
      task({ uid: 3, start: "2026-02-16", finish: "2026-02-20", predecessors: [fs(2)] }),
    ]);
    expect(moved(parsed)).toEqual([]);
  });

  it("does not flag a milestone on its predecessor's finish, or what follows it", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-06" }),
      task({
        uid: 2,
        start: "2026-02-06",
        finish: "2026-02-06",
        milestone: true,
        predecessors: [fs(1)],
      }),
      task({ uid: 3, start: "2026-02-09", finish: "2026-02-13", predecessors: [fs(2)] }),
    ]);
    expect(moved(parsed)).toEqual([]);
  });

  it("treats a milestone-flagged task with a duration as a normal task", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-06", milestone: true }),
      task({ uid: 2, start: "2026-02-09", finish: "2026-02-13", predecessors: [fs(1)] }),
    ]);
    expect(moved(parsed)).toEqual([]);
  });

  it("does not flag summary rows", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-13", summary: true }),
      task({ uid: 2, start: "2026-02-02", finish: "2026-02-06", outlineLevel: 2 }),
      task({
        uid: 3,
        start: "2026-02-09",
        finish: "2026-02-13",
        outlineLevel: 2,
        predecessors: [fs(2)],
      }),
    ]);
    expect(moved(parsed)).toEqual([]);
  });

  it("counts a start-no-earlier-than date in working days", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-06" }),
      task({
        uid: 2,
        start: "2026-02-16",
        finish: "2026-02-20",
        constraintType: 4, // SNET
        constraintDate: "2026-02-16",
      }),
      task({ uid: 3, start: "2026-02-23", finish: "2026-02-27", predecessors: [fs(2)] }),
    ]);
    expect(moved(parsed)).toEqual([]);
  });

  it("keeps a started task on its file start", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-03" }),
      task({
        uid: 2,
        start: "2026-02-04",
        finish: "2026-02-10",
        percent: 40,
        actualStart: "2026-02-04",
      }),
    ]);
    expect(moved(parsed)).toEqual([]);
  });

  it("still flags a task that starts later than its links allow", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-06" }),
      task({ uid: 2, start: "2026-02-16", finish: "2026-02-20", predecessors: [fs(1)] }),
    ]);
    const deltas = compareCanonicalToCpm(parsed);
    const late = deltas.find((d) => d.uid === 2)!;
    expect(cpmWouldMove(late)).toBe(true);
    expect(late.cpmStart).toBe("2026-02-09");
    expect(late.cpmFinish).toBe("2026-02-13");
    expect(late.startShiftDays).toBe(-7);
  });

  it("honours non-working exception days from the calendar", () => {
    const parsed = schedule([
      task({ uid: 1, start: "2026-02-02", finish: "2026-02-06" }),
      // Monday 9 Feb is a holiday, so the follow-on starts Tuesday.
      task({ uid: 2, start: "2026-02-10", finish: "2026-02-16", predecessors: [fs(1)] }),
    ]);
    parsed.calendars = [
      {
        ...STANDARD,
        exceptions: [{ date: "2026-02-09", name: "Holiday", working: false }],
      },
    ];
    expect(moved(parsed)).toEqual([]);
  });
});
