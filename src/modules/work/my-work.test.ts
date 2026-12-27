import { describe, expect, it } from "vitest";

import type { DailyLog } from "@/modules/field/daily-logs";
import type { Inspection, PunchItem } from "@/modules/field-control/store";
import type { AppNotification } from "@/modules/notifications/store";
import type { Approval, PurchaseRequest } from "@/modules/procurement/store";
import type { Task } from "@/modules/tasks/store";
import {
  isMyWorkTask,
  isOwnedByMe,
  selectMyApprovals,
  selectMyDailyLogs,
  selectMyInspections,
  selectMyPunch,
  selectMyPurchaseRequests,
  selectMyRfis,
  selectMySubmittals,
  selectMyUnreadNotifications,
  selectMyWorkTasks,
} from "@/modules/work/my-work";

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

const me = { id: "u-me", full_name: "Devon Dumas" };
const today = "2026-11-26";

describe("isMyWorkTask", () => {
  it("matches assignee or ball-in-court, not other people", () => {
    expect(isMyWorkTask(task({ assignee_id: "u-me" }), "u-me")).toBe(true);
    expect(
      isMyWorkTask(
        task({ assignee_id: "u-other", ball_in_court_id: "u-me" }),
        "u-me"
      )
    ).toBe(true);
    expect(isMyWorkTask(task({ assignee_id: "u-other" }), "u-me")).toBe(false);
    expect(isMyWorkTask(task({ assignee_id: null }), "u-me")).toBe(false);
  });
});

describe("selectMyWorkTasks", () => {
  it("queue is mine-only and drops completed work, including others' in-progress", () => {
    const rows = selectMyWorkTasks(
      [
        task({ id: "mine-open", title: "Mine", assignee_id: "u-me", status: "todo" }),
        task({
          id: "theirs",
          title: "Everyone's in progress",
          assignee_id: "u-other",
          status: "in_progress",
        }),
        task({
          id: "mine-done",
          title: "Finished",
          assignee_id: "u-me",
          status: "done",
          progress: 100,
        }),
      ],
      "u-me",
      today,
      null
    );
    expect(rows.map((r) => r.task.id)).toEqual(["mine-open"]);
  });

  it("due filters stay mine-only", () => {
    const rows = selectMyWorkTasks(
      [
        task({
          id: "mine-late",
          assignee_id: "u-me",
          end_date: "2026-11-01",
        }),
        task({
          id: "theirs-late",
          assignee_id: "u-other",
          end_date: "2026-11-01",
        }),
      ],
      "u-me",
      today,
      "overdue"
    );
    expect(rows.map((r) => r.task.id)).toEqual(["mine-late"]);
  });
});

describe("procurement / field / notifications ownership", () => {
  it("keeps open PRs requested by the user", () => {
    const prs = [
      { id: "a", requested_by: "u-me", status: "submitted" },
      { id: "b", requested_by: "u-me", status: "converted" },
      { id: "c", requested_by: "u-other", status: "draft" },
    ] as PurchaseRequest[];
    expect(selectMyPurchaseRequests(prs, "u-me").map((p) => p.id)).toEqual(["a"]);
  });

  it("keeps pending approvals for the user's role only", () => {
    const approvals = [
      { id: "a", status: "pending", assignee_role: "Admin" },
      { id: "b", status: "pending", assignee_role: "Project Manager" },
      { id: "c", status: "approved", assignee_role: "Admin" },
    ] as Approval[];
    expect(selectMyApprovals(approvals, "Admin").map((a) => a.id)).toEqual(["a"]);
    // Passed to an Admin because nobody decided: still waiting for one.
    const late = [{ ...approvals[0]!, id: "late", status: "escalated" as const, assignee_role: "Admin" }];
    expect(selectMyApprovals(late, "Admin").map((a) => a.id)).toEqual(["late"]);
  });

  it("matches field owners by user id or display name", () => {
    expect(isOwnedByMe("u-me", me)).toBe(true);
    expect(isOwnedByMe("Devon Dumas", me)).toBe(true);
    expect(isOwnedByMe("Sara Site", me)).toBe(false);
    const punch = [
      { id: "p1", created_by: "u-me", status: "open", deleted_at: null },
      { id: "p2", created_by: "u-me", status: "closed", deleted_at: null },
      { id: "p3", created_by: "u-other", status: "open", deleted_at: null },
    ] as PunchItem[];
    expect(selectMyPunch(punch, me).map((p) => p.id)).toEqual(["p1"]);
    const given = [
      { id: "p4", created_by: "u-other", assignee_id: "u-me", status: "open", deleted_at: null },
    ] as PunchItem[];
    expect(selectMyPunch(given, me).map((p) => p.id)).toEqual(["p4"]);
    const inspections = [
      { id: "i1", created_by: "u-me", result: "pending", deleted_at: null },
      { id: "i2", created_by: "u-me", result: "pass", deleted_at: null },
    ] as Inspection[];
    expect(selectMyInspections(inspections, me).map((i) => i.id)).toEqual(["i1"]);
  });

  it("lists RFIs and submittals when the user is ball in court", () => {
    const rfis = [
      {
        id: "r1",
        status: "open",
        deleted_at: null,
        ball_in_court_id: "u-me",
        due_date: "2026-11-28",
      },
      {
        id: "r2",
        status: "open",
        deleted_at: null,
        ball_in_court_id: "u-other",
      },
      {
        id: "r3",
        status: "answered",
        deleted_at: null,
        ball_in_court_id: "u-me",
      },
    ] as unknown as import("@/modules/field-control/store").Rfi[];
    expect(selectMyRfis(rfis, me).map((r) => r.id)).toEqual(["r1"]);
    const subs = [
      {
        id: "s1",
        status: "under_review",
        deleted_at: null,
        ball_in_court_name: "Devon Dumas",
        due_date: "2026-11-27",
      },
      {
        id: "s2",
        status: "approved",
        deleted_at: null,
        ball_in_court_id: "u-me",
      },
    ] as unknown as import("@/modules/field-control/store").Submittal[];
    expect(selectMySubmittals(subs, me).map((s) => s.id)).toEqual(["s1"]);
  });

  it("keeps recent daily logs owned by the user", () => {
    const logs = [
      { id: "l1", created_by: "Devon Dumas", log_date: "2026-11-25" },
      { id: "l2", created_by: "Devon Dumas", log_date: "2026-11-01" },
      { id: "l3", created_by: "Sara Site", log_date: "2026-11-26" },
    ] as DailyLog[];
    expect(selectMyDailyLogs(logs, me, today).map((l) => l.id)).toEqual(["l1"]);
  });

  it("keeps unread notifications for that user only", () => {
    const notes = [
      { id: "n1", user_id: "u-me", read_at: null },
      { id: "n2", user_id: "u-me", read_at: "2026-11-26T12:00:00Z" },
      { id: "n3", user_id: "u-other", read_at: null },
    ] as AppNotification[];
    expect(selectMyUnreadNotifications(notes, "u-me").map((n) => n.id)).toEqual([
      "n1",
    ]);
  });
});
