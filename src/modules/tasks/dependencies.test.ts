import { describe, expect, it } from "vitest";

import { computeCpm } from "@/lib/schedule/cpm";
import {
  findDependencyCycles,
  formatLink,
  isBlocked,
  planSuccessorShifts,
  predecessorLoopIds,
  waitingOn,
  wouldCreateCycle,
} from "@/modules/tasks/dependencies";
import { dueCounts, dueInfo } from "@/modules/tasks/overdue";
import type { DependencyType, Task } from "@/modules/tasks/store";

function task(id: string, p: Partial<Task> = {}): Task {
  return {
    id,
    org_id: "org-1",
    project_id: "p1",
    title: id.toUpperCase(),
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: "2026-12-01",
    end_date: "2026-12-05",
    progress: 0,
    parent_id: null,
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "",
    ...p,
  };
}

const dep = (id: string, type: DependencyType = "FS", lag = 0) => ({
  depends_on_task_id: id,
  type,
  lag_days: lag,
});

const map = (tasks: Task[]) => new Map(tasks.map((t) => [t.id, t]));
const today = "2026-12-03";

describe("wouldCreateCycle", () => {
  const a = task("a");
  const b = task("b", { dependencies: [dep("a")] });
  const c = task("c", { dependencies: [dep("b")] });
  it("detects direct and transitive loops", () => {
    expect(wouldCreateCycle([a, b, c], "a", "c")).toBe(true);
    expect(wouldCreateCycle([a, b, c], "a", "b")).toBe(true);
    expect(wouldCreateCycle([a, b, c], "a", "a")).toBe(true);
  });
  it("allows non-looping links", () => {
    expect(wouldCreateCycle([a, b, c], "c", "a")).toBe(false);
  });
});

describe("findDependencyCycles", () => {
  it("returns empty when the graph is a DAG", () => {
    const a = task("a");
    const b = task("b", { dependencies: [dep("a")] });
    expect(findDependencyCycles([a, b])).toEqual([]);
  });

  it("finds a mutual loop", () => {
    const a = task("a", { dependencies: [dep("b")] });
    const b = task("b", { dependencies: [dep("a")] });
    const cycles = findDependencyCycles([a, b]);
    expect(cycles).toHaveLength(1);
    expect(new Set(cycles[0])).toEqual(new Set(["a", "b"]));
  });
});

describe("waitingOn", () => {
  it("FS waits until the predecessor finishes", () => {
    const a = task("a", { status: "in_progress", progress: 50 });
    const b = task("b", { dependencies: [dep("a")] });
    const w = waitingOn(b, map([a, b]), today, "in_progress");
    expect(w).toHaveLength(1);
    expect(w[0]!.condition).toBe("must finish first");
    const done = { ...a, status: "done" as const, progress: 100 };
    expect(waitingOn(b, map([done, b]), today, "in_progress")).toEqual([]);
  });

  it("SS needs the predecessor started plus lag", () => {
    const a = task("a", { status: "in_progress", progress: 10, start_date: "2026-12-02" });
    const b = task("b", { dependencies: [dep("a", "SS", 3)] });
    const w = waitingOn(b, map([a, b]), today, "in_progress");
    expect(w[0]!.condition).toBe("lag until 2026-12-05");
    expect(waitingOn(b, map([a, b]), "2026-12-05", "in_progress")).toEqual([]);
  });

  it("FF only gates completion", () => {
    const a = task("a");
    const b = task("b", { dependencies: [dep("a", "FF")] });
    expect(waitingOn(b, map([a, b]), today, "in_progress")).toEqual([]);
    expect(waitingOn(b, map([a, b]), today, "done")).toHaveLength(1);
  });

  it("ignores cancelled predecessors", () => {
    const a = task("a", { status: "cancelled" });
    const b = task("b", { dependencies: [dep("a")] });
    expect(waitingOn(b, map([a, b]), today, "in_progress")).toEqual([]);
  });

  it("does not throw when dependencies is missing or not an array", () => {
    const a = task("a");
    const missing = task("b", { dependencies: undefined as unknown as Task["dependencies"] });
    const object = task("c", { dependencies: { depends_on_task_id: "a" } as unknown as Task["dependencies"] });
    expect(waitingOn(missing, map([a, missing]), today, "in_progress")).toEqual([]);
    expect(waitingOn(object, map([a, object]), today, "in_progress")).toEqual([]);
    expect(wouldCreateCycle([a, object], "c", "a")).toBe(false);
  });
});

describe("isBlocked / dueCounts.blocked", () => {
  it("counts todo tasks whose start passed but predecessors hold them", () => {
    const a = task("a", { status: "in_progress", progress: 20 });
    const b = task("b", { start_date: "2026-12-02", dependencies: [dep("a")] });
    const later = task("c", { start_date: "2026-12-20", end_date: "2026-12-22", dependencies: [dep("a")] });
    const stuck = task("d", { status: "blocked" });
    expect(isBlocked(b, map([a, b]), today)).toBe(true);
    expect(isBlocked(later, map([a, later]), today)).toBe(false);
    expect(dueCounts([a, b, later, stuck], today)).toMatchObject({ blocked: 1, waiting: 1 });
  });
});

describe("planSuccessorShifts", () => {
  it("pushes FS successors transitively, keeping duration", () => {
    const a = task("a", { start_date: "2026-12-01", end_date: "2026-12-10" });
    const b = task("b", { start_date: "2026-12-06", end_date: "2026-12-08", dependencies: [dep("a")] });
    const c = task("c", { start_date: "2026-12-09", end_date: "2026-12-09", dependencies: [dep("b", "FS", 2)] });
    const shifts = planSuccessorShifts([a, b, c], "a");
    const byId = new Map(shifts.map((s) => [s.task.id, s]));
    expect(byId.get("b")!.to).toEqual({ start: "2026-12-11", end: "2026-12-13" });
    expect(byId.get("c")!.to).toEqual({ start: "2026-12-16", end: "2026-12-16" });
  });

  it("never pulls successors earlier", () => {
    const a = task("a", { start_date: "2026-12-01", end_date: "2026-12-02" });
    const b = task("b", { start_date: "2026-12-20", end_date: "2026-12-21", dependencies: [dep("a")] });
    expect(planSuccessorShifts([a, b], "a")).toEqual([]);
  });

  it("reports locked successors without moving them or their successors", () => {
    const a = task("a", { start_date: "2026-12-01", end_date: "2026-12-10" });
    const b = task("b", {
      start_date: "2026-12-06",
      end_date: "2026-12-08",
      date_locked: true,
      dependencies: [dep("a")],
    });
    const c = task("c", { start_date: "2026-12-09", end_date: "2026-12-09", dependencies: [dep("b")] });
    const shifts = planSuccessorShifts([a, b, c], "a");
    expect(shifts).toHaveLength(1);
    expect(shifts[0]!.locked).toBe(true);
  });

  it("handles SS lag and FF", () => {
    const a = task("a", { start_date: "2026-12-05", end_date: "2026-12-10" });
    const ss = task("ss", { start_date: "2026-12-05", end_date: "2026-12-06", dependencies: [dep("a", "SS", 2)] });
    const ff = task("ff", { start_date: "2026-12-01", end_date: "2026-12-04", dependencies: [dep("a", "FF")] });
    const byId = new Map(planSuccessorShifts([a, ss, ff], "a").map((s) => [s.task.id, s]));
    expect(byId.get("ss")!.to.start).toBe("2026-12-07");
    expect(byId.get("ff")!.to).toEqual({ start: "2026-12-07", end: "2026-12-10" });
  });
});

describe("formatLink", () => {
  it("formats type and lag", () => {
    expect(formatLink(dep("a"))).toBe("FS");
    expect(formatLink(dep("a", "SS", 2))).toBe("SS+2d");
    expect(formatLink(dep("a", "FF", -1))).toBe("FF-1d");
    expect(formatLink({ depends_on_task_id: "a", type: null, lag_days: null })).toBe("FS");
  });
});

describe("typed CPM", () => {
  it("applies SS lag and keeps the long FS chain critical", () => {
    const res = computeCpm([
      { id: "a", duration_days: 10, links: [] },
      { id: "b", duration_days: 3, links: [{ id: "a", type: "SS", lag: 2 }] },
      { id: "c", duration_days: 4, links: [{ id: "a", type: "FS" }] },
    ]);
    const r = new Map(res.map((x) => [x.id, x]));
    expect(r.get("b")!.es).toBe(2);
    expect(r.get("c")!.es).toBe(10);
    expect(r.get("c")!.critical).toBe(true);
    expect(r.get("b")!.critical).toBe(false);
  });

  it("FF aligns finishes", () => {
    const res = computeCpm([
      { id: "a", duration_days: 6, links: [] },
      { id: "b", duration_days: 2, links: [{ id: "a", type: "FF", lag: 1 }] },
    ]);
    const b = res.find((x) => x.id === "b")!;
    expect(b.ef).toBe(7);
  });
});

describe("manual overdue flag", () => {
  it("forces Overdue regardless of dates and clears on completion", () => {
    const flagged = task("a", { end_date: "2027-01-31", overdue_flag_reason: "Not mobilised" });
    expect(dueInfo(flagged, today)).toMatchObject({ state: "overdue", flagged: true });
    const undated = task("b", { start_date: null, end_date: null, overdue_flag_reason: "x" });
    expect(dueInfo(undated, today).state).toBe("overdue");
    expect(dueInfo({ ...flagged, status: "done", progress: 100 }, today).state).toBe("none");
    expect(dueCounts([flagged], today).late).toBe(1);
  });
});

describe("predecessorLoopIds (1.46.0 one-pass loop check)", () => {
  it("agrees with wouldCreateCycle for every candidate on random graphs", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 40; round += 1) {
      const n = 4 + Math.floor(rand() * 20);
      const ids = Array.from({ length: n }, (_, i) => `t${i}`);
      const tasks = ids.map((id, i) =>
        task(id, {
          // Links only to earlier tasks keep the graph acyclic, like a real plan.
          dependencies: ids
            .slice(0, i)
            .filter(() => rand() < 0.25)
            .map((d) => ({ depends_on_task_id: d, type: "FS" as DependencyType, lag_days: 0 })),
        })
      );
      for (const target of ids) {
        const loops = predecessorLoopIds(tasks, target);
        for (const candidate of ids) {
          expect(loops.has(candidate), `${target} ← ${candidate}`).toBe(
            wouldCreateCycle(tasks, target, candidate)
          );
        }
      }
    }
  });

  it("is the task and everything downstream of it", () => {
    const tasks = [
      task("a"),
      task("b", { dependencies: [{ depends_on_task_id: "a", type: "FS", lag_days: 0 }] }),
      task("c", { dependencies: [{ depends_on_task_id: "b", type: "SS", lag_days: 0 }] }),
      task("d"),
    ];
    expect([...predecessorLoopIds(tasks, "a")].sort()).toEqual(["a", "b", "c"]);
    expect([...predecessorLoopIds(tasks, "d")]).toEqual(["d"]);
  });
});
