import { describe, expect, it } from "vitest";

import type { Task, TaskDependency } from "@/modules/tasks/store";
import {
  lagWords,
  successorLinks,
  successorOptions,
  upstreamIds,
  withSuccessorLink,
} from "@/modules/tasks/successors";

function task(id: string, start: string | null, deps: TaskDependency[] = []): Task {
  return {
    id,
    org_id: "org",
    project_id: "p",
    title: id.toUpperCase(),
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: start,
    end_date: start,
    parent_id: null,
    progress: 0,
    dependencies: deps,
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "2026-12-05T00:00:00.000Z",
  };
}

const dep = (id: string, type: TaskDependency["type"] = "FS", lag: number | null = 0): TaskDependency => ({
  depends_on_task_id: id,
  type,
  lag_days: lag,
});

// a → b → c, a → d (SS+2), e stands alone.
const tasks = [
  task("a", "2026-12-01"),
  task("c", "2026-12-10", [dep("b")]),
  task("b", "2026-12-05", [dep("a")]),
  task("d", "2026-12-03", [dep("a", "SS", 2), dep("e", null, null)]),
  task("e", "2026-12-02"),
];

describe("successor links", () => {
  it("lists tasks that depend on this one, with type and lag, in schedule order", () => {
    expect(successorLinks(tasks, "a").map((s) => [s.task.id, s.type, s.lag_days])).toEqual([
      ["d", "SS", 2],
      ["b", "FS", 0],
    ]);
    // Legacy rows: null type is FS, null lag is 0.
    expect(successorLinks(tasks, "e").map((s) => [s.task.id, s.type, s.lag_days])).toEqual([["d", "FS", 0]]);
    expect(successorLinks(tasks, "c")).toEqual([]);
  });

  it("finds everything upstream", () => {
    expect([...upstreamIds(tasks, "c")].sort()).toEqual(["a", "b"]);
    expect([...upstreamIds(tasks, "a")]).toEqual([]);
  });

  it("offers new successors and marks ones that would close a loop", () => {
    const opts = successorOptions(tasks, "b");
    expect(opts.map((o) => [o.task.id, o.loops])).toEqual([
      ["a", true], // b already depends on a
      ["d", false],
      ["e", false],
    ]);
  });

  it("adds, changes and removes only the link to this task", () => {
    const d = tasks.find((t) => t.id === "d")!;
    expect(withSuccessorLink(d, "a", { type: "FF", lag_days: -1 })).toEqual([
      { depends_on_task_id: "e", type: "FS", lag_days: 0 },
      { depends_on_task_id: "a", type: "FF", lag_days: -1 },
    ]);
    expect(withSuccessorLink(d, "a", null)).toEqual([{ depends_on_task_id: "e", type: "FS", lag_days: 0 }]);
    const e = tasks.find((t) => t.id === "e")!;
    expect(withSuccessorLink(e, "c", { type: "SS", lag_days: 900 })).toEqual([
      { depends_on_task_id: "c", type: "SS", lag_days: 365 },
    ]);
  });

  it("words lag and lead", () => {
    expect(lagWords(0)).toBe("");
    expect(lagWords(3)).toBe("lag 3d");
    expect(lagWords(-2)).toBe("lead 2d");
  });
});
