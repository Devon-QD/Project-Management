import { describe, expect, it } from "vitest";

import { buildBurnupSeries } from "@/modules/insights/burnup";
import { buildCfdSeries } from "@/modules/insights/cfd";
import type { StatusEventLike, TaskLike } from "@/modules/insights/types";

function ev(
  partial: Partial<StatusEventLike> &
    Pick<StatusEventLike, "task_id" | "changed_at" | "to_status">
): StatusEventLike {
  return {
    task_id: partial.task_id,
    from_status: partial.from_status ?? null,
    to_status: partial.to_status,
    changed_at: partial.changed_at,
  };
}

describe("burnup", () => {
  it("tracks scope and cumulative completions", () => {
    const events = [
      ev({
        task_id: "a",
        to_status: "todo",
        changed_at: "2026-01-05T12:00:00Z",
      }),
      ev({
        task_id: "b",
        to_status: "todo",
        changed_at: "2026-01-06T12:00:00Z",
      }),
      ev({
        task_id: "a",
        from_status: "todo",
        to_status: "done",
        changed_at: "2026-01-10T12:00:00Z",
      }),
    ];
    const tasks: TaskLike[] = [
      { id: "a", status: "done" },
      { id: "b", status: "todo" },
    ];
    const series = buildBurnupSeries({
      events,
      tasks,
      asOf: "2026-01-12",
    });
    const last = series[series.length - 1]!;
    expect(last.scope).toBe(2);
    expect(last.completed).toBe(1);
    const onDone = series.find((p) => p.date === "2026-01-10");
    expect(onDone?.completed).toBe(1);
  });
});

describe("cfd", () => {
  it("stacks board statuses by day from history", () => {
    const events = [
      ev({
        task_id: "a",
        to_status: "todo",
        changed_at: "2026-01-05T12:00:00Z",
      }),
      ev({
        task_id: "a",
        from_status: "todo",
        to_status: "in_progress",
        changed_at: "2026-01-07T12:00:00Z",
      }),
      ev({
        task_id: "a",
        from_status: "in_progress",
        to_status: "done",
        changed_at: "2026-01-09T12:00:00Z",
      }),
      ev({
        task_id: "b",
        to_status: "blocked",
        changed_at: "2026-01-08T12:00:00Z",
      }),
    ];
    const tasks: TaskLike[] = [
      { id: "a", status: "done" },
      { id: "b", status: "blocked" },
    ];
    const series = buildCfdSeries({
      events,
      tasks,
      asOf: "2026-01-10",
    });
    const on7 = series.find((p) => p.date === "2026-01-07")!;
    expect(on7.counts.in_progress).toBe(1);
    expect(on7.counts.todo ?? 0).toBe(0);
    const on10 = series.find((p) => p.date === "2026-01-10")!;
    expect(on10.counts.done).toBe(1);
    expect(on10.counts.blocked).toBe(1);
  });
});
