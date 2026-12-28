import { describe, expect, it } from "vitest";

import {
  ballInCourt,
  dueCounts,
  dueInfo,
  isBehindPlan,
  matchesDueFilter,
  parseDueFilter,
  varianceDays,
} from "@/modules/tasks/overdue";
import type { Task } from "@/modules/tasks/store";

function task(p: Partial<Task>): Task {
  return {
    id: crypto.randomUUID(),
    org_id: "org-1",
    project_id: "p1",
    title: "T",
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: "2026-11-01",
    end_date: "2026-11-20",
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

const today = "2026-11-25";

describe("dueInfo", () => {
  it("classifies due soon within 3 days (inclusive of today)", () => {
    expect(dueInfo(task({ end_date: "2026-11-25" }), today)).toMatchObject({
      state: "due_soon",
      daysLeft: 0,
    });
    expect(dueInfo(task({ end_date: "2026-11-28" }), today).state).toBe("due_soon");
    expect(dueInfo(task({ end_date: "2026-11-29" }), today).state).toBe("none");
  });

  it("is overdue past due and seriously overdue after 7 days", () => {
    expect(dueInfo(task({ end_date: "2026-11-24" }), today)).toMatchObject({
      state: "overdue",
      daysLate: 1,
    });
    expect(dueInfo(task({ end_date: "2026-11-18" }), today).state).toBe("overdue");
    expect(dueInfo(task({ end_date: "2026-11-17" }), today)).toMatchObject({
      state: "seriously_overdue",
      daysLate: 8,
    });
  });

  it("clears when complete, cancelled, N/A, or undated", () => {
    expect(dueInfo(task({ end_date: "2026-11-01", status: "done" }), today).state).toBe("none");
    expect(dueInfo(task({ end_date: "2026-11-01", status: "cancelled" }), today).state).toBe("none");
    expect(dueInfo(task({ end_date: "2026-11-01", status: "na" }), today).state).toBe("none");
    expect(dueInfo(task({ end_date: null }), today).state).toBe("none");
  });

  it("does not throw when today is missing or unparseable", () => {
    expect(dueInfo(task({ end_date: "2026-11-01" }), "").state).toBe("none");
    expect(dueInfo(task({ end_date: "2026-11-01" }), undefined as unknown as string).state).toBe("none");
    expect(dueInfo(task({ end_date: "not-a-date" }), today).state).toBe("none");
  });
});

describe("filters, variance, ball in court", () => {
  it("filters by due state", () => {
    expect(matchesDueFilter("seriously_overdue", "overdue")).toBe(true);
    expect(matchesDueFilter("due_soon", "overdue")).toBe(false);
    expect(matchesDueFilter("due_soon", "attention")).toBe(true);
    expect(matchesDueFilter("none", "attention")).toBe(false);
    expect(parseDueFilter("overdue")).toBe("overdue");
    expect(parseDueFilter("critical")).toBeNull();
  });

  it("computes variance vs baseline due", () => {
    expect(varianceDays(task({ end_date: "2026-11-30", baseline_due: "2026-11-20" }))).toBe(10);
    expect(varianceDays(task({ end_date: "2026-11-18", baseline_due: "2026-11-20" }))).toBe(-2);
    expect(varianceDays(task({ baseline_due: null }))).toBeNull();
  });

  it("defaults ball in court to the assignee", () => {
    expect(ballInCourt(task({ assignee_id: "u1", assignee_name: "Ann" }))).toEqual({
      id: "u1",
      name: "Ann",
      explicit: false,
    });
    expect(
      ballInCourt(
        task({ assignee_id: "u1", ball_in_court_id: "u2", ball_in_court_name: "Bo" })
      )
    ).toEqual({ id: "u2", name: "Bo", explicit: true });
  });

  it("counts due states", () => {
    const c = dueCounts(
      [
        task({ end_date: "2026-11-26" }),
        task({ end_date: "2026-11-24" }),
        task({ end_date: "2026-11-01" }),
        task({ end_date: "2026-11-01", status: "done" }),
      ],
      today
    );
    expect(c).toEqual({ due_soon: 1, overdue: 1, seriously_overdue: 1, blocked: 0, waiting: 0, late: 2, behind_plan: 2 });
  });

  it("measures behind plan against the baseline finish, so rescheduling does not hide it (1.51)", () => {
    // Work left moved past today by a schedule update: no longer past its finish, still behind plan.
    const moved = task({ end_date: "2026-12-18", baseline_due: "2026-11-01", status: "in_progress", progress: 40 });
    expect(isBehindPlan(moved, today)).toBe(true);
    expect(dueInfo(moved, today).state).not.toBe("overdue");
    // No baseline: the current finish is the plan.
    expect(isBehindPlan(task({ end_date: "2026-11-01", baseline_due: null }), today)).toBe(true);
    // Done is never behind.
    expect(isBehindPlan(task({ end_date: "2026-11-01", baseline_due: "2026-11-01", status: "done" }), today)).toBe(false);
    // Ahead of a later baseline but past the current finish: needs a status update, not behind plan.
    const early = task({ end_date: "2026-11-01", baseline_due: "2027-01-01" });
    expect(isBehindPlan(early, today)).toBe(false);
    const c = dueCounts([moved, early], today);
    expect(c.behind_plan).toBe(1);
    expect(c.late).toBe(1);
    expect(matchesDueFilter(dueInfo(moved, today).state, "behind_plan", true)).toBe(true);
  });
});
