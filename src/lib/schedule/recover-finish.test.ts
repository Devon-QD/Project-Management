import { describe, expect, it } from "vitest";

import type { CostRate } from "@/lib/schedule/cost-loading";
import {
  planRecovery,
  type RecoverAssignment,
  type RecoverResource,
  type RecoverTask,
} from "@/lib/schedule/recover-finish";

/**
 * February 2027 (no T&T fixed holidays): Mon 1 Feb is the status date.
 * Dig (2 weeks) → Frame (2 weeks) → Fit-out (1 week); Survey runs beside
 * Dig with float.
 */
const STATUS = "2027-02-01";

const task = (over: Partial<RecoverTask> & Pick<RecoverTask, "id" | "start" | "finish">): RecoverTask => ({
  title: over.id,
  ...over,
});

const TASKS: RecoverTask[] = [
  task({ id: "dig", start: "2027-02-01", finish: "2027-02-12" }),
  task({ id: "frame", start: "2027-02-15", finish: "2027-02-26", links: [{ id: "dig" }] }),
  task({ id: "fit", start: "2027-03-01", finish: "2027-03-05", links: [{ id: "frame" }] }),
  task({ id: "survey", start: "2027-02-01", finish: "2027-02-05" }),
];

const RESOURCES: RecoverResource[] = [
  { id: "crew", name: "Concrete crew", type: "work", standard_rate: 100 },
  { id: "carp", name: "Carpenters", type: "work", standard_rate: 80 },
  { id: "elec", name: "Electrician", type: "work", standard_rate: 200 },
  { id: "surv", name: "Surveyor", type: "work", standard_rate: 50 },
];

/** Concrete crew has an overtime rate; carpenters fall back to 1.5 × (TT$120). */
const RATES: CostRate[] = [
  { resource_id: "crew", effective_from: null, standard_rate: 100, overtime_rate: 150 },
  { resource_id: "carp", effective_from: null, standard_rate: 80, overtime_rate: null },
  { resource_id: "elec", effective_from: null, standard_rate: 200, overtime_rate: 400 },
  { resource_id: "surv", effective_from: null, standard_rate: 50, overtime_rate: 60 },
];

const ASSIGNMENTS: RecoverAssignment[] = [
  { id: "a-dig", task_id: "dig", resource_id: "crew", units: 1, work_hours: 80 },
  { id: "a-frame", task_id: "frame", resource_id: "carp", units: 1, work_hours: 80 },
  { id: "a-fit", task_id: "fit", resource_id: "elec", units: 1, work_hours: 40 },
  { id: "a-survey", task_id: "survey", resource_id: "surv", units: 1, work_hours: 40 },
];

function plan(
  days: number,
  over: {
    tasks?: RecoverTask[];
    resources?: RecoverResource[];
    assignments?: RecoverAssignment[];
    maxOvertimePerDay?: number;
  } = {}
) {
  return planRecovery({
    tasks: over.tasks ?? TASKS,
    resources: over.resources ?? RESOURCES,
    assignments: over.assignments ?? ASSIGNMENTS,
    rates: RATES,
    options: { days, statusDate: STATUS, maxOvertimePerDay: over.maxOvertimePerDay },
  });
}

describe("Recover the finish", () => {
  it("puts overtime on the cheapest critical task first and brings the finish back", () => {
    const r = plan(2);
    expect(r.gained).toBe(2);
    expect(r.finish).toEqual({ before: "2027-03-05", after: "2027-03-03" });
    // Frame costs TT$40 an hour more on overtime (120 − 80), Dig TT$50, Fit-out TT$200: Frame twice.
    expect(r.changes).toHaveLength(1);
    const frame = r.changes[0]!;
    expect(frame).toMatchObject({
      taskId: "frame",
      shorterBy: 2,
      to: { start: "2027-02-15", finish: "2027-02-24" },
      addedHours: 16,
      addedCost: 640,
    });
    expect(frame.overtime).toEqual([
      { assignmentId: "a-frame", resourceId: "carp", resourceName: "Carpenters", before: 0, after: 16, workHours: null },
    ]);
    expect(frame.reason).toBe("Overtime (Carpenters +16 h): 2 working days shorter, +TT$640.00");
    expect(r.addedCost).toBe(640);
    expect(r.shortfall).toBeNull();
  });

  it("costs the overtime at the assignment's rate table (1.40)", () => {
    const r = planRecovery({
      tasks: TASKS,
      resources: RESOURCES,
      assignments: ASSIGNMENTS.map((a) => (a.id === "a-frame" ? { ...a, rate_table: "B" } : a)),
      // Carpenters' table B: overtime TT$100 an hour, TT$20 over the standard rate.
      rates: [...RATES, { resource_id: "carp", effective_from: null, standard_rate: 80, overtime_rate: 100, rate_table: "B" }],
      options: { days: 2, statusDate: STATUS },
    });
    expect(r.changes[0]).toMatchObject({ taskId: "frame", addedHours: 16, addedCost: 320 });
  });

  it("moves the tasks after a shortened one earlier, keeping their length", () => {
    const r = plan(2);
    const fit = r.moves.find((m) => m.taskId === "fit");
    expect(fit).toMatchObject({
      kind: "follows",
      from: { start: "2027-03-01", finish: "2027-03-05" },
      to: { start: "2027-02-25", finish: "2027-03-03" },
    });
    expect(fit?.reason).toBe("Earlier by 2 working days: a task before it finishes sooner with overtime");
    // Off the critical path: never touched.
    expect(r.moves.some((m) => m.taskId === "survey" || m.taskId === "dig")).toBe(false);
  });

  it("goes on to the next cheapest task when a weekly overtime cap is reached", () => {
    const capped = RESOURCES.map((r) => (r.id === "carp" ? { ...r, max_overtime_week: 10 } : r));
    const r = plan(4, { resources: capped });
    expect(r.gained).toBe(4);
    // Frame takes two days (2 h a day: 10 h in its first week), then the cap stops it; Dig takes the other two.
    expect(r.changes.map((c) => [c.taskId, c.shorterBy, c.addedCost])).toEqual([
      ["frame", 2, 640],
      ["dig", 2, 800],
    ]);
    const dig = r.changes[1]!;
    expect(dig.to).toEqual({ start: "2027-02-01", finish: "2027-02-10" });
    const frame = r.moves.find((m) => m.taskId === "frame")!;
    expect(frame.to).toEqual({ start: "2027-02-11", finish: "2027-02-22" });
    expect(r.finish.after).toBe("2027-03-01");
  });

  it("keeps each day's overtime under the daily limit", () => {
    const r = plan(10, { maxOvertimePerDay: 1 });
    // One day off a two-week task is 8 h over 9 days (0.9 h a day); a second day needs 2 h a day.
    expect(r.changes.map((c) => [c.taskId, c.shorterBy])).toEqual([
      ["frame", 1],
      ["dig", 1],
    ]);
    expect(r.gained).toBe(2);
    expect(r.shortfall).toBe("Only 2 working days can come back with overtime within the caps.");
    expect(r.blocked.map((b) => b.reason)).toContain("Carpenters would need more than 1 h overtime a day");
  });

  it("shortens both of two parallel critical paths, since one alone brings nothing back", () => {
    const tasks = [
      task({ id: "east", start: "2027-02-01", finish: "2027-02-12" }),
      task({ id: "west", start: "2027-02-01", finish: "2027-02-12" }),
    ];
    const assignments = [
      { id: "a-east", task_id: "east", resource_id: "carp", units: 1, work_hours: 80 },
      { id: "a-west", task_id: "west", resource_id: "crew", units: 1, work_hours: 80 },
    ];
    const r = plan(1, { tasks, assignments });
    expect(r.gained).toBe(1);
    expect(r.changes.map((c) => c.taskId).sort()).toEqual(["east", "west"]);
    expect(r.addedCost).toBe(320 + 400);
  });

  it("undoes overtime that brings nothing back, and says what is in the way", () => {
    const tasks = [
      task({ id: "east", start: "2027-02-01", finish: "2027-02-12" }),
      task({ id: "west", start: "2027-02-01", finish: "2027-02-12", status: "in_progress" }),
    ];
    const assignments = [
      { id: "a-east", task_id: "east", resource_id: "carp", units: 1, work_hours: 80 },
      { id: "a-west", task_id: "west", resource_id: "crew", units: 1, work_hours: 80 },
    ];
    const r = plan(1, { tasks, assignments });
    expect(r.gained).toBe(0);
    expect(r.changes).toEqual([]);
    expect(r.moves).toEqual([]);
    expect(r.shortfall).toBe("No critical task can take overtime (“west”: it has started).");
  });

  it("leaves started, locked, finished and unstaffed tasks alone", () => {
    const tasks = [
      task({ id: "a", start: "2027-01-25", finish: "2027-02-05" }),
      task({ id: "b", start: "2027-02-08", finish: "2027-02-12", links: [{ id: "a" }], date_locked: true }),
      task({ id: "c", start: "2027-02-15", finish: "2027-02-19", links: [{ id: "b" }] }),
    ];
    const assignments = [
      { id: "a1", task_id: "a", resource_id: "crew", units: 1, work_hours: 80 },
      { id: "b1", task_id: "b", resource_id: "crew", units: 1, work_hours: 40 },
    ];
    const r = plan(1, { tasks, assignments });
    expect(r.gained).toBe(0);
    expect(Object.fromEntries(r.blocked.map((b) => [b.taskId, b.reason]))).toEqual({
      a: "it has started",
      b: "its dates are locked",
      c: "nobody is assigned to it",
    });
  });

  it("works out empty hours first, and saves them with the overtime", () => {
    const assignments = ASSIGNMENTS.map((a) => (a.id === "a-frame" ? { ...a, work_hours: null } : a));
    const r = plan(1, { assignments });
    expect(r.changes[0]!.overtime[0]).toMatchObject({ assignmentId: "a-frame", after: 8, workHours: 80 });
  });

  it("shortens a split task inside its last piece", () => {
    const tasks = TASKS.map((t) =>
      t.id === "frame"
        ? {
            ...t,
            finish: "2027-03-02",
            segments: [
              { start: "2027-02-15", finish: "2027-02-19" },
              { start: "2027-02-24", finish: "2027-03-02" },
            ],
          }
        : t.id === "fit"
          ? { ...t, start: "2027-03-03", finish: "2027-03-09" }
          : t
    );
    const r = plan(1, { tasks });
    const frame = r.changes.find((c) => c.taskId === "frame")!;
    expect(frame.to).toEqual({ start: "2027-02-15", finish: "2027-03-01" });
    expect(r.gained).toBe(1);
  });

  it("asks for nothing, changes nothing", () => {
    const r = plan(0);
    expect(r.changes).toEqual([]);
    expect(r.moves).toEqual([]);
    expect(r.gained).toBe(0);
    expect(r.shortfall).toBeNull();
  });
});
