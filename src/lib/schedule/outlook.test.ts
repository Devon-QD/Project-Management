import { describe, expect, it } from "vitest";

import { outlookReason, projectOutlook } from "@/lib/schedule/outlook";
import type { Task } from "@/modules/tasks/store";

const task = (over: Partial<Task>) =>
  ({
    id: "a",
    parent_id: null,
    deleted_at: null,
    status: "todo",
    progress: 0,
    start_date: "2026-12-01",
    end_date: "2027-03-10",
    baseline_due: null,
    ...over,
  }) as Task;

describe("projectOutlook", () => {
  const today = "2026-12-28";

  it("compares the finish with the baseline", () => {
    const at = (baseline_due: string | null) => projectOutlook([task({ baseline_due })], today);
    expect(at("2027-03-05")).toMatchObject({ slipDays: 5, tone: "slipping" });
    expect(at("2027-03-05").headline).toMatch(/5 days late$/);
    expect(at("2027-02-01").tone).toBe("late");
    expect(at("2027-03-10").headline).toMatch(/on plan$/);
    expect(at("2027-03-11").headline).toMatch(/1 day early$/);
    expect(at(null).slipDays).toBeNull();
  });

  it("says so when the finish has passed, or all is done", () => {
    expect(projectOutlook([task({ end_date: "2026-12-27" })], today)).toMatchObject({ tone: "late" });
    expect(projectOutlook([task({ end_date: "2026-12-27" })], today).headline).toMatch(/1 day ago$/);
    expect(
      projectOutlook([task({ end_date: "2026-12-27", status: "done", progress: 100 })], today).headline
    ).toMatch(/^Finished/);
  });

  it("never says on plan when the work is behind", () => {
    const at = (done: number) =>
      projectOutlook([task({ baseline_due: "2027-03-10" })], today, { done, planned: 50 });
    expect(at(7).tone).toBe("late");
    expect(at(7).headline).toMatch(/but work is behind plan$/);
    expect(at(40).tone).toBe("slipping");
    expect(at(48).headline).toMatch(/on plan$/);
  });

  it("gives the reason in plain words", () => {
    const k = { taskCount: 10, pctComplete: 7, planned: 83.2, overdueCount: 8, blockedCount: 1 };
    expect(outlookReason(k)).toBe("83% should be done by now, 7% is. 8 tasks are behind plan. 1 is blocked.");
    expect(outlookReason({ ...k, pctComplete: 83, overdueCount: 0, blockedCount: 0 })).toBe(
      "Nothing is late or blocked."
    );
    expect(outlookReason({ ...k, taskCount: 0 })).toBe("No tasks yet.");
  });

  it("copes with no dates", () => {
    expect(projectOutlook([], today).tone).toBe("none");
  });
});
