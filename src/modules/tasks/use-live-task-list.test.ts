import { describe, expect, it } from "vitest";

import { liveTaskStamp } from "@/modules/tasks/live-task-stamp";
import type { Task } from "@/modules/tasks/store";

function row(partial: Partial<Task> & Pick<Task, "id">): Task {
  return {
    org_id: "o",
    project_id: "p",
    title: "Mobilisation",
    version: 1,
    updated_at: "2026-01-01T00:00:00.000Z",
    start_date: "2026-01-06",
    end_date: "2026-01-10",
    ...partial,
  } as Task;
}

describe("liveTaskStamp", () => {
  it("changes when another session saves new due dates", () => {
    const before = [row({ id: "t1" })];
    const after = [
      row({
        id: "t1",
        version: 2,
        end_date: "2026-01-11",
        updated_at: "2026-11-27T20:00:00.000Z",
      }),
    ];
    expect(liveTaskStamp(before)).not.toBe(liveTaskStamp(after));
  });
});
