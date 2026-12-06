import { describe, expect, it } from "vitest";

import { levelResources, type LevelAssignment, type LevelOptions, type LevelTask } from "@/lib/schedule/leveling";

// Monday 1 Feb 2027, on the standard day (08:00–12:00, 13:00–17:00).
const MON = "2027-02-01";
const TUE = "2027-02-02";
const crew = { id: "crew", name: "Crane crew", type: "work", max_units: 1 };

/** A part-day job on one day: times as stored (null = the day's start or end). */
const job = (id: string, start: string | null, end: string | null, extra: Partial<LevelTask> = {}): LevelTask => ({
  id,
  title: id.toUpperCase(),
  start: MON,
  finish: MON,
  start_time: start,
  end_time: end,
  ...extra,
});
const on = (...ids: string[]): LevelAssignment[] => ids.map((task_id) => ({ task_id, resource_id: "crew", units: 1 }));
const level = (tasks: LevelTask[], assignments: LevelAssignment[], options: Partial<LevelOptions> = {}, resources = [crew]) =>
  levelResources({ tasks, resources, assignments, options: { mode: "allow_finish", ...options } });

describe("levelling hour by hour (1.42)", () => {
  it("day by day leaves two morning jobs on one crew; hour by hour moves one to the afternoon", () => {
    const tasks = [job("a", null, "12:00", { level_priority: 800 }), job("b", null, "12:00")];
    expect(level(tasks, on("a", "b")).moves).toEqual([]);

    const r = level(tasks, on("a", "b"), { basis: "hour" });
    expect(r.basis).toBe("hour");
    expect(r.moves).toHaveLength(1);
    expect(r.moves[0]).toMatchObject({
      taskId: "b",
      from: { start: MON, finish: MON, startTime: null, finishTime: "12:00", label: "Mon 1 Feb 08:00–12:00" },
      to: { start: MON, finish: MON, startTime: "13:00", finishTime: null, label: "Mon 1 Feb 13:00–17:00" },
      days: 0,
      minutes: 240,
      cause: "resource",
      blockedById: "a",
      reason: "Delayed 4 hours (to 13:00): Crane crew busy on 'A' until 12:00",
    });
    expect(r.resources).toEqual([{ resourceId: "crew", name: "Crane crew", before: 1, after: 0 }]);
    expect(r.finish.days).toBe(0);
  });

  it("a third morning job goes to the next morning", () => {
    const tasks = [
      job("a", null, "12:00", { level_priority: 900 }),
      job("b", null, "12:00", { level_priority: 700 }),
      job("c", null, "12:00"),
    ];
    const r = level(tasks, on("a", "b", "c"), { basis: "hour" });
    const to = Object.fromEntries(r.moves.map((m) => [m.taskId, [m.to.start, m.to.startTime, m.to.finishTime]]));
    expect(to).toEqual({ b: [MON, "13:00", null], c: [TUE, null, "12:00"] });
    expect(r.moves.find((m) => m.taskId === "c")!.reason).toMatch(/^Delayed to Tue 2 Feb 08:00: Crane crew busy on/);
    expect(r.conflicts).toEqual([]);
  });

  it("Only within float keeps the finish day: the job that does not fit is listed", () => {
    const tasks = [
      job("a", null, "12:00", { level_priority: 900 }),
      job("b", null, "12:00", { level_priority: 700 }),
      job("c", null, "12:00"),
    ];
    const r = level(tasks, on("a", "b", "c"), { basis: "hour", mode: "within_float" });
    expect(r.moves.map((m) => [m.taskId, m.to.startTime])).toEqual([["b", "13:00"]]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ taskId: "c", first: MON, days: 1 });
    expect(r.conflicts[0]!.reason).toMatch(/without moving the finish date/);
  });

  it("a successor follows by the hour, and an hour lag is kept exactly", () => {
    const tasks = [
      job("x", null, "10:00", { level_priority: 900 }),
      job("a", null, "10:00"),
      // B follows A two hours after it finishes: 10:00 + 2 h = 12:00, so 13:00 after lunch.
      job("b", "13:00", "15:00", { links: [{ id: "a", type: "FS", lag: 0, hours: 2 }] }),
    ];
    const r = level(tasks, on("x", "a"), { basis: "hour" });
    const byId = Object.fromEntries(r.moves.map((m) => [m.taskId, m]));
    expect(byId.a!.to).toMatchObject({ start: MON, startTime: "10:00", finishTime: "12:00" });
    // A now finishes at 12:00: two working hours later is 15:00.
    expect(byId.b!.to).toMatchObject({ start: MON, startTime: "15:00", finishTime: null });
    expect(byId.b!).toMatchObject({ cause: "logic", waitsForId: "a" });
    expect(byId.b!.reason).toBe("Delayed 2 hours (to 15:00): waits for 'A', which moved");
  });

  it("a whole-day task at half the crew leaves no room for a job at 100 %", () => {
    const tasks = [
      { id: "w", title: "W", start: MON, finish: MON, level_priority: 900 } satisfies LevelTask,
      job("j", null, "12:00"),
    ];
    const assignments: LevelAssignment[] = [
      { task_id: "w", resource_id: "crew", units: 0.5 },
      { task_id: "j", resource_id: "crew", units: 1 },
    ];
    // Day by day the day's total fits (0.5 + 0.5).
    expect(level(tasks, assignments).moves).toEqual([]);
    const r = level(tasks, assignments, { basis: "hour" });
    expect(r.moves.map((m) => [m.taskId, m.to.start, m.to.startTime, m.to.finishTime])).toEqual([["j", TUE, null, "12:00"]]);
  });

  it("room for both on a crew of two, and protected jobs stay where they are", () => {
    const tasks = [job("a", null, "12:00"), job("b", null, "12:00")];
    expect(level(tasks, on("a", "b"), { basis: "hour" }, [{ ...crew, max_units: 2 }]).moves).toEqual([]);

    const locked = [job("a", null, "12:00", { date_locked: true }), job("b", null, "12:00", { date_locked: true })];
    const r = level(locked, on("a", "b"), { basis: "hour" });
    expect(r.moves).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]!.reason).toMatch(/nothing here can move/);
  });
});
