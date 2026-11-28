import { describe, expect, it } from "vitest";

import { isoToDay } from "@/modules/schedule/gantt-model";
import {
  LOOKAHEAD_DAYS,
  filterLookaheadTasks,
  lookaheadDisplayDate,
  lookaheadLeaves,
  lookaheadSpan,
  lookaheadWindow,
  taskOverlapsLookahead,
} from "@/modules/schedule/lookahead";
import type { Task } from "@/modules/tasks/store";

function task(p: Partial<Task> & { id: string }): Task {
  return {
    org_id: "o",
    project_id: "p",
    title: p.id,
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: "2026-11-26",
    end_date: "2026-11-28",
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

const AS_OF = "2026-11-26";

describe("lookahead window", () => {
  it("is 21 calendar days inclusive of as-of", () => {
    const w = lookaheadWindow(AS_OF);
    expect(w.from).toBe("2026-11-26");
    expect(w.to).toBe("2026-12-16");
    expect(isoToDay(w.to) - isoToDay(w.from) + 1).toBe(LOOKAHEAD_DAYS);
    const span = lookaheadSpan(isoToDay(AS_OF));
    expect(span.end - span.start + 1).toBe(21);
  });
});

describe("lookaheadLeaves", () => {
  it("includes starts, finishes, and in-progress overlap; excludes closed and outside", () => {
    const starts = task({
      id: "starts",
      start_date: "2026-12-01",
      end_date: "2027-01-15",
    });
    const finishes = task({
      id: "finishes",
      start_date: "2026-10-01",
      end_date: "2026-12-10",
      status: "in_progress",
      progress: 40,
    });
    const through = task({
      id: "through",
      start_date: "2026-01-01",
      end_date: "2027-06-01",
      status: "in_progress",
      progress: 10,
    });
    const tooLate = task({
      id: "late",
      start_date: "2026-12-17",
      end_date: "2026-12-20",
    });
    const tooEarly = task({
      id: "early",
      start_date: "2026-11-01",
      end_date: "2026-11-25",
    });
    const done = task({
      id: "done",
      start_date: "2026-11-26",
      end_date: "2026-11-30",
      status: "done",
      progress: 100,
    });
    const parent = task({
      id: "parent",
      start_date: "2026-11-26",
      end_date: "2026-12-16",
    });
    const child = task({
      id: "child",
      parent_id: "parent",
      start_date: "2026-11-27",
      end_date: "2026-11-29",
    });
    const ids = lookaheadLeaves(
      [starts, finishes, through, tooLate, tooEarly, done, parent, child],
      AS_OF
    ).map((t) => t.id);
    expect(ids.sort()).toEqual(["child", "finishes", "starts", "through"]);
  });

  it("returns the same task objects (no copies, no date rewrite)", () => {
    const leaf = task({ id: "leaf" });
    const out = lookaheadLeaves([leaf], AS_OF);
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(leaf);
    expect(out[0]!.start_date).toBe("2026-11-26");
    expect(out[0]!.end_date).toBe("2026-11-28");
  });
});

describe("filterLookaheadTasks", () => {
  it("keeps WBS ancestors of matching leaves, same object identity", () => {
    const root = task({
      id: "root",
      start_date: "2026-01-01",
      end_date: "2027-01-01",
    });
    const heading = task({
      id: "h",
      parent_id: "root",
      start_date: "2026-01-01",
      end_date: "2027-01-01",
    });
    const leaf = task({
      id: "leaf",
      parent_id: "h",
      start_date: "2026-12-01",
      end_date: "2026-12-05",
    });
    const other = task({
      id: "other",
      parent_id: "h",
      start_date: "2027-03-01",
      end_date: "2027-03-10",
    });
    const out = filterLookaheadTasks([root, heading, leaf, other], AS_OF);
    expect(out.map((t) => t.id)).toEqual(["root", "h", "leaf"]);
    expect(out[0]).toBe(root);
    expect(out[2]).toBe(leaf);
    expect(leaf.start_date).toBe("2026-12-01");
  });

  it("is empty when nothing overlaps the window", () => {
    expect(
      filterLookaheadTasks(
        [
          task({
            id: "x",
            start_date: "2027-01-01",
            end_date: "2027-01-10",
          }),
        ],
        AS_OF
      )
    ).toEqual([]);
  });
});

describe("overlap + display date", () => {
  it("treats a milestone on as-of as in-window", () => {
    const m = task({
      id: "m",
      start_date: "2026-11-26",
      end_date: "2026-11-26",
    });
    const w = lookaheadWindow(AS_OF);
    expect(taskOverlapsLookahead(m, w)).toBe(true);
    expect(lookaheadDisplayDate(m, w)).toBe("2026-11-26");
  });

  it("prefers start when the start falls in the window", () => {
    const t = task({
      id: "t",
      start_date: "2026-12-01",
      end_date: "2027-02-01",
    });
    expect(lookaheadDisplayDate(t, lookaheadWindow(AS_OF))).toBe("2026-12-01");
  });
});
