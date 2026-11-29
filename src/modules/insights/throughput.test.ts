import { describe, expect, it } from "vitest";

import {
  hasEnoughThroughputHistory,
  isCompletionEvent,
  remainingBacklog,
  weeklyThroughputSeries,
  weeksOfEventHistory,
} from "@/modules/insights/throughput";
import type { StatusEventLike, TaskLike } from "@/modules/insights/types";

function ev(
  partial: Partial<StatusEventLike> &
    Pick<StatusEventLike, "changed_at" | "to_status">
): StatusEventLike {
  return {
    task_id: partial.task_id ?? "t1",
    from_status: partial.from_status ?? "todo",
    to_status: partial.to_status,
    changed_at: partial.changed_at,
  };
}

describe("throughput aggregation", () => {
  it("detects completion events only", () => {
    expect(
      isCompletionEvent(
        ev({
          to_status: "done",
          from_status: "in_progress",
          changed_at: "2026-01-01T12:00:00Z",
        })
      )
    ).toBe(true);
    expect(
      isCompletionEvent(
        ev({
          to_status: "done",
          from_status: "done",
          changed_at: "2026-01-01T12:00:00Z",
        })
      )
    ).toBe(false);
    expect(
      isCompletionEvent(
        ev({
          to_status: "in_progress",
          from_status: "todo",
          changed_at: "2026-01-01T12:00:00Z",
        })
      )
    ).toBe(false);
  });

  it("buckets weekly completions including zero weeks", () => {
    // asOf Sun 2026-01-25 → Monday week 2026-01-19; last 4 weeks:
    // 2025-12-29, 2026-01-05, 2026-01-12, 2026-01-19
    const events = [
      ev({ task_id: "a", to_status: "done", changed_at: "2026-01-06T15:00:00Z" }),
      ev({ task_id: "b", to_status: "done", changed_at: "2026-01-07T15:00:00Z" }),
      ev({ task_id: "c", to_status: "done", changed_at: "2026-01-20T15:00:00Z" }),
    ];
    const weeks = weeklyThroughputSeries(events, "2026-01-25", 4);
    expect(weeks.map((w) => [w.weekStart, w.completions])).toEqual([
      ["2025-12-29", 0],
      ["2026-01-05", 2],
      ["2026-01-12", 0],
      ["2026-01-19", 1],
    ]);
  });

  it("requires ≥4 weeks of history", () => {
    const events = [
      ev({
        to_status: "todo",
        from_status: null,
        changed_at: "2026-01-20T12:00:00Z",
      }),
    ];
    expect(weeksOfEventHistory(events, "2026-01-25")).toBe(1);
    expect(hasEnoughThroughputHistory(events, "2026-01-25")).toBe(false);

    const older = [
      ev({
        to_status: "todo",
        from_status: null,
        changed_at: "2025-12-01T12:00:00Z",
      }),
      ev({ to_status: "done", changed_at: "2026-01-10T12:00:00Z" }),
    ];
    expect(hasEnoughThroughputHistory(older, "2026-01-25")).toBe(true);
  });

  it("counts remaining leaf backlog excluding done/cancelled/na and parents", () => {
    const tasks: TaskLike[] = [
      { id: "p", status: "in_progress", parent_id: null },
      { id: "c1", status: "todo", parent_id: "p" },
      { id: "c2", status: "done", parent_id: "p" },
      { id: "c3", status: "cancelled", parent_id: "p" },
      { id: "solo", status: "blocked", parent_id: null },
    ];
    expect(remainingBacklog(tasks)).toBe(2);
  });
});
