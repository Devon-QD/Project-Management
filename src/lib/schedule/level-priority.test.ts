import { describe, expect, it } from "vitest";

import {
  levelPriorityOf,
  normalizeLevelPriority,
  priorityFromNumber,
  storedLevelPriority,
} from "@/lib/schedule/level-priority";
import { levelResources, type LevelAssignment, type LevelTask } from "@/lib/schedule/leveling";

// February 2027: Mondays are the 1st, 8th, 15th and 22nd.
const crew = { id: "crew", name: "Crane crew", type: "work", max_units: 1 };
const task = (id: string, start: string, finish: string, extra: Partial<LevelTask> = {}): LevelTask => ({
  id,
  title: id.toUpperCase(),
  start,
  finish,
  ...extra,
});
const on = (...ids: string[]): LevelAssignment[] => ids.map((task_id) => ({ task_id, resource_id: "crew", units: 1 }));

describe("levelling priority 0–1000 (1.41)", () => {
  it("reads Project's numbers and the everyday priorities", () => {
    expect(levelPriorityOf({ priority: "medium" })).toBe(500);
    expect(levelPriorityOf({ priority: "critical" })).toBe(900);
    expect(levelPriorityOf({ priority: "low", level_priority: 650 })).toBe(650);
    expect(levelPriorityOf({})).toBe(500);
    expect(normalizeLevelPriority("1200")).toBe(1000);
    expect(normalizeLevelPriority(-3)).toBe(0);
    expect(normalizeLevelPriority("x")).toBeNull();
    expect(priorityFromNumber(600)).toBe("high");
    // 500 is medium as it is; 600 and 1000 are kept.
    expect(storedLevelPriority(500)).toBeNull();
    expect(storedLevelPriority(600)).toBe(600);
    expect(storedLevelPriority(1000)).toBe(1000);
  });

  it("delays the lower priority of two clashing tasks", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { level_priority: 300 }),
      task("b", "2027-02-01", "2027-02-05", { level_priority: 800 }),
    ];
    const r = levelResources({ tasks, resources: [crew], assignments: on("a", "b"), options: { mode: "allow_finish" } });
    expect(r.moves.map((m) => m.taskId)).toEqual(["a"]);
    expect(r.moves[0]!.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
  });

  it("never moves a task at 1000 (do not level), and lists it", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { level_priority: 1000, title: "Crane lift" }),
      task("b", "2027-02-03", "2027-02-04"),
    ];
    const r = levelResources({ tasks, resources: [crew], assignments: on("a", "b"), options: { mode: "allow_finish" } });
    expect(r.moves.map((m) => m.taskId)).toEqual(["b"]);
    expect(r.protected).toEqual([{ taskId: "a", title: "Crane lift", why: "Priority 1000 (do not level)" }]);
  });

  it("Priority, Standard places higher priority first even when it starts later", () => {
    const tasks = [
      task("early", "2027-02-01", "2027-02-05", { level_priority: 200 }),
      task("late", "2027-02-03", "2027-02-05", { level_priority: 900 }),
    ];
    const standard = levelResources({ tasks, resources: [crew], assignments: on("early", "late"), options: { mode: "allow_finish" } });
    expect(standard.moves.map((m) => m.taskId)).toEqual(["late"]);
    const byPriority = levelResources({
      tasks,
      resources: [crew],
      assignments: on("early", "late"),
      options: { mode: "allow_finish", order: "priority" },
    });
    expect(byPriority.moves.map((m) => m.taskId)).toEqual(["early"]);
    expect(byPriority.moves[0]!.to.start).toBe("2027-02-08");
  });
});
