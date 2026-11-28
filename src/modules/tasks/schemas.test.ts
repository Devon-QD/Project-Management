import { describe, expect, it } from "vitest";

import {
  changedTaskFields,
  createTaskSchema,
  progressSchema,
} from "@/modules/tasks/schemas";
import type { Task } from "@/modules/tasks/store";

const PROJECT = "00000000-0000-4000-8000-000000000502";

function base(overrides: Record<string, string> = {}) {
  return {
    project_id: PROJECT,
    title: "Hoarding",
    description: "",
    start_date: "",
    end_date: "",
    parent_id: "",
    ...overrides,
  };
}

describe("createTaskSchema", () => {
  it("accepts a minimal task with defaults", () => {
    const r = createTaskSchema.parse(base());
    expect(r).toMatchObject({
      title: "Hoarding",
      priority: "medium",
      start_date: null,
      end_date: null,
      parent_id: null,
    });
  });

  it("rejects a blank title", () => {
    expect(createTaskSchema.safeParse(base({ title: "   " })).success).toBe(
      false
    );
  });

  it("rejects end before start", () => {
    const r = createTaskSchema.safeParse(
      base({ start_date: "2026-02-10", end_date: "2026-02-01" })
    );
    expect(r.success).toBe(false);
  });

  it("rejects a non-uuid parent and unknown priority", () => {
    expect(createTaskSchema.safeParse(base({ parent_id: "abc" })).success).toBe(
      false
    );
    expect(
      createTaskSchema.safeParse(base({ priority: "urgent" })).success
    ).toBe(false);
  });
});

describe("progressSchema", () => {
  it.each([0, 55, 100])("accepts %s", (v) => {
    expect(progressSchema.safeParse(v).success).toBe(true);
  });
  it.each([-1, 101, 12.5, Number.NaN])("rejects %s", (v) => {
    expect(progressSchema.safeParse(v).success).toBe(false);
  });
});

describe("changedTaskFields", () => {
  const task = {
    progress: 40,
    status: "in_progress",
    checklist: [{ id: "a", text: "x", done: false }],
  } as unknown as Task;

  it("ignores unchanged and undefined values", () => {
    expect(
      changedTaskFields(task, {
        progress: 40,
        status: undefined,
        checklist: [{ id: "a", text: "x", done: false }],
      })
    ).toEqual([]);
  });

  it("reports changed values", () => {
    expect(
      changedTaskFields(task, { progress: 41, status: "in_progress" })
    ).toEqual(["progress"]);
  });
});
