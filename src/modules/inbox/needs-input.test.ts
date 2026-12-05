import { describe, expect, it } from "vitest";

import {
  approvalAckStamp,
  approvalItem,
  badgeLabel,
  ballAckStamp,
  ballItem,
  dateDueState,
  deadlineAckStamp,
  deadlineItem,
  deadlineMs,
  deadlineWindow,
  mentionItem,
  requestItem,
  selectBallInCourt,
  selectDueApprovals,
  selectMyOpenTasks,
  selectOpenRequests,
  selectUnreadMentions,
  sortNeedsInput,
  summarizeNeedsInput,
  timeDueLabel,
  timeDueState,
  withoutAcknowledged,
  type NeedsInputItem,
} from "@/modules/inbox/needs-input";
import type { InputRequest } from "@/modules/input-requests/model";

const TODAY = "2026-12-05";
/** 2026-12-05 12:00 in Trinidad (UTC−4). */
const NOW = Date.parse("2026-12-05T16:00:00.000Z");
const HOUR = 3_600_000;

const ctx = {
  projectId: "p1",
  projectLabel: "P-1 · Tower",
  taskId: "t1",
  taskTitle: "Pour slab",
  href: "/projects/p1/tasks?task=t1",
};

function request(p: Partial<InputRequest>): InputRequest {
  return {
    id: crypto.randomUUID(),
    org_id: "org-1",
    project_id: "p1",
    task_id: "t1",
    from_user_id: "u-a",
    from_name: "Ann Asker",
    to_user_id: "u-me",
    to_name: "Me",
    question: "Which mix?",
    deadline: "2026-12-07",
    blocking: false,
    status: "open",
    answer: null,
    pulse_id: null,
    notification_id: null,
    created_at: "2026-12-04T10:00:00.000Z",
    updated_at: "2026-12-04T10:00:00.000Z",
    answered_at: null,
    acknowledged_at: null,
    cancelled_at: null,
    cancelled_by_name: null,
    ...p,
  };
}

function reqItem(p: Partial<InputRequest>) {
  return requestItem(request(p), { ...ctx, todayIso: TODAY });
}

describe("due states", () => {
  it("dates are due until the end of that Trinidad day", () => {
    expect(deadlineMs("2026-12-05")).toBe(Date.parse("2026-12-06T03:59:59.999Z"));
    expect(dateDueState("2026-12-04", TODAY)).toBe("overdue");
    expect(dateDueState("2026-12-05", TODAY)).toBe("due_soon");
    expect(dateDueState("2026-12-08", TODAY)).toBe("due_soon");
    expect(dateDueState("2026-12-09", TODAY)).toBe("later");
    expect(dateDueState(null, TODAY)).toBe("none");
  });

  it("approval times: overdue once passed, due soon within three days", () => {
    expect(timeDueState(new Date(NOW - HOUR).toISOString(), NOW)).toBe("overdue");
    expect(timeDueState(new Date(NOW + 20 * HOUR).toISOString(), NOW)).toBe("due_soon");
    expect(timeDueState(new Date(NOW + 80 * HOUR).toISOString(), NOW)).toBe("later");
    expect(timeDueLabel(new Date(NOW + 20 * HOUR).toISOString(), NOW)).toBe("Due in 20 h");
    expect(timeDueLabel(new Date(NOW - 5 * HOUR).toISOString(), NOW)).toBe("Overdue by 5 h");
    expect(timeDueLabel(new Date(NOW - 50 * HOUR).toISOString(), NOW)).toBe("2 days overdue");
  });
});

describe("selection", () => {
  it("keeps only my unread mentions", () => {
    const rows = [
      { id: "1", mentioned_user_id: "u-me", read_at: null },
      { id: "2", mentioned_user_id: "u-me", read_at: "2026-12-01T00:00:00Z" },
      { id: "3", mentioned_user_id: "u-other", read_at: null },
    ];
    expect(selectUnreadMentions(rows, "u-me").map((m) => m.id)).toEqual(["1"]);
  });

  it("keeps only open requests addressed to me", () => {
    const rows = [
      request({ id: "open-mine" }),
      request({ id: "answered", status: "answered" }),
      request({ id: "acked", status: "acknowledged" }),
      request({ id: "cancelled", status: "cancelled" }),
      request({ id: "theirs", to_user_id: "u-other" }),
      request({ id: "i-asked", from_user_id: "u-me", to_user_id: "u-a" }),
    ];
    expect(selectOpenRequests(rows, "u-me").map((r) => r.id)).toEqual(["open-mine"]);
  });

  it("approvals: my role, pending or escalated, due soon or overdue", () => {
    const base = { amount_base: 100 };
    const rows = [
      { ...base, id: "soon", status: "pending", assignee_role: "Project Manager", due_at: new Date(NOW + 10 * HOUR).toISOString() },
      { ...base, id: "late", status: "escalated", assignee_role: "Admin", due_at: new Date(NOW - HOUR).toISOString() },
      { ...base, id: "far", status: "pending", assignee_role: "Project Manager", due_at: new Date(NOW + 200 * HOUR).toISOString() },
      { ...base, id: "decided", status: "approved", assignee_role: "Project Manager", due_at: new Date(NOW).toISOString() },
      { ...base, id: "other-role", status: "pending", assignee_role: "Finance", due_at: new Date(NOW).toISOString() },
    ];
    expect(selectDueApprovals(rows, ["Project Manager"], NOW).map((a) => a.id)).toEqual(["soon"]);
    expect(selectDueApprovals(rows, ["Project Manager", "Admin"], NOW).map((a) => a.id)).toEqual(["soon", "late"]);
  });

  it("ball in court: explicit, open, not deleted", () => {
    const t = (p: Record<string, unknown>) => ({
      id: crypto.randomUUID(),
      status: "in_progress",
      progress: 10,
      version: 1,
      deleted_at: null,
      ball_in_court_id: "u-me",
      ...p,
    });
    const rows = [
      t({ id: "mine" }),
      t({ id: "done", status: "done", progress: 100 }),
      t({ id: "deleted", deleted_at: "2026-12-01T00:00:00Z" }),
      t({ id: "theirs", ball_in_court_id: "u-other" }),
      t({ id: "assignee-only", ball_in_court_id: null }),
    ];
    expect(selectBallInCourt(rows, "u-me").map((x) => x.id)).toEqual(["mine"]);
  });
});

describe("items", () => {
  it("a request says who is waiting and whether it blocks", () => {
    const plain = reqItem({});
    expect(plain).toMatchObject({
      kind: "request",
      title: "Ann Asker needs your input",
      body: "Which mix?",
      due: "due_soon",
      dueLabel: "Due in 2 days",
      canReply: true,
      replyLabel: "Answer",
      canAcknowledge: true,
    });
    expect(reqItem({ blocking: true }).title).toBe("Ann Asker is blocked until you answer");
  });

  it("a mention offers Reply only where a comment can be posted", () => {
    const m = { id: "m1", mentioned_user_id: "u-me", read_at: null, snippet: "Hi @[Me](u-me)", created_at: "2026-12-05T10:00:00Z", author_id: "u-a" };
    const item = mentionItem(m, { ...ctx, authorName: "Ann Asker", where: "a comment on task “Pour slab”", canReply: true });
    expect(item).toMatchObject({ title: "Ann Asker mentioned you in a comment on task “Pour slab”", due: "none", replyLabel: "Reply" });
    expect(mentionItem(m, { ...ctx, authorName: "Ann", where: "RFI “R-1”", canReply: false }).replyLabel).toBeNull();
  });
});

describe("acknowledgements", () => {
  it("an approval comes back when it escalates or falls overdue", () => {
    const a = { id: "a1", status: "pending", assignee_role: "Project Manager", due_at: new Date(NOW + 5 * HOUR).toISOString(), amount_base: 10 };
    const stamp = approvalAckStamp(a, NOW);
    expect(approvalAckStamp(a, NOW + HOUR)).toBe(stamp);
    expect(approvalAckStamp(a, NOW + 6 * HOUR)).not.toBe(stamp);
    expect(approvalAckStamp({ ...a, status: "escalated", assignee_role: "Admin" }, NOW)).not.toBe(stamp);
  });

  it("a ball-in-court task comes back when it changes", () => {
    expect(ballAckStamp({ ball_in_court_id: "u-me", version: 3 })).toBe("u-me|v3");
    expect(ballAckStamp({ ball_in_court_id: "u-me", version: 4 })).not.toBe("u-me|v3");
  });

  it("drops only approvals / ball items acknowledged in their current state", () => {
    const a = approvalItem(
      { id: "a1", status: "pending", assignee_role: "PM", due_at: new Date(NOW + HOUR).toISOString(), amount_base: 5 },
      { ...ctx, nowMs: NOW, poNumber: "PO-1", amountLabel: "TTD 5.00", createdAt: "2026-12-04T00:00:00Z" }
    );
    const b = ballItem(
      { id: "t9", title: "Strip forms", status: "todo", progress: 0, version: 2, ball_in_court_id: "u-me", end_date: "2026-12-10" },
      { ...ctx, todayIso: TODAY, assigneeName: "Bo", canReply: true }
    );
    const r = reqItem({ id: "r1" });
    const acks = new Map([
      ["approval:a1", a.stamp!],
      ["task:t9", "u-me|v1"], // acknowledged an older version
      ["request:r1", "ignored"],
    ]);
    expect(withoutAcknowledged([a, b, r], acks).map((i) => i.key)).toEqual(["ball:t9", "request:r1"]);
  });
});

describe("order", () => {
  it("overdue first, then by deadline, then no deadline newest first; blockers break ties", () => {
    const later = reqItem({ id: "later", deadline: "2026-12-20" });
    const soon = reqItem({ id: "soon", deadline: "2026-12-06" });
    const veryLate = reqItem({ id: "very-late", deadline: "2026-11-20" });
    const late = reqItem({ id: "late", deadline: "2026-12-04" });
    const soonBlocker = reqItem({ id: "soon-blocker", deadline: "2026-12-06", blocking: true });
    const m = (id: string, at: string): NeedsInputItem =>
      mentionItem(
        { id, mentioned_user_id: "u-me", read_at: null, snippet: "x", created_at: at, author_id: "u-a" },
        { ...ctx, authorName: "Ann", where: "task “T”", canReply: true }
      );
    const oldMention = m("old", "2026-12-01T00:00:00Z");
    const newMention = m("new", "2026-12-05T00:00:00Z");
    const approvalLate = approvalItem(
      { id: "ap", status: "escalated", assignee_role: "Admin", due_at: "2026-12-03T12:00:00.000Z", amount_base: 1 },
      { ...ctx, nowMs: NOW, poNumber: "PO-9", amountLabel: "1", createdAt: "2026-12-01T00:00:00Z" }
    );
    const sorted = sortNeedsInput([
      later,
      oldMention,
      soon,
      newMention,
      late,
      soonBlocker,
      veryLate,
      approvalLate,
    ]).map((i) => i.id);
    expect(sorted).toEqual([
      "very-late",
      "ap",
      "late",
      "soon-blocker",
      "soon",
      "later",
      "new",
      "old",
    ]);
  });

  it("summarises counts for the badge and header", () => {
    const items = [
      reqItem({ id: "a", deadline: "2026-12-01", blocking: true }),
      reqItem({ id: "b" }),
    ];
    expect(summarizeNeedsInput(items)).toEqual({
      total: 2,
      overdue: 1,
      blockers: 1,
      byKind: { request: 2, mention: 0, approval: 0, ball: 0, deadline: 0 },
    });
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(7)).toBe("7");
    expect(badgeLabel(120)).toBe("99+");
  });
});

describe("task deadlines (1.19.1)", () => {
  // Mon–Fri; 2026-12-05 is a Saturday, 2026-12-08 (Tue) a holiday.
  const cal = {
    weekdays: [false, true, true, true, true, true, false],
    exceptions: [{ date: "2026-12-08", working: false }],
  };

  it("lists a deadline up to 5 working days away, or passed", () => {
    expect(deadlineWindow("2026-12-05", TODAY, cal)).toEqual({
      due: "due_soon",
      workingDays: 0,
      label: "Deadline today",
    });
    expect(deadlineWindow("2026-12-06", TODAY, cal)?.label).toBe("Deadline before the next working day");
    expect(deadlineWindow("2026-12-07", TODAY, cal)?.label).toBe("Deadline in 1 working day");
    // Mon, Wed, Thu, Fri (the holiday does not count), Mon 14 = 5.
    expect(deadlineWindow("2026-12-14", TODAY, cal)).toMatchObject({ due: "due_soon", workingDays: 5 });
    expect(deadlineWindow("2026-12-15", TODAY, cal)).toBeNull();
    // Passed on Friday: one working day ago as of the weekend; at least one.
    expect(deadlineWindow("2026-12-04", TODAY, cal)).toEqual({
      due: "overdue",
      workingDays: 1,
      label: "Deadline passed 1 working day ago",
    });
    expect(deadlineWindow("2026-12-01", "2026-12-07", cal)?.label).toBe("Deadline passed 4 working days ago");
  });

  it("takes only my open tasks", () => {
    const base = { status: "todo", progress: 0, version: 1, deleted_at: null };
    const rows = [
      { ...base, id: "a", assignee_id: "me" },
      { ...base, id: "b", assignee_id: "you" },
      { ...base, id: "c", assignee_id: "me", status: "done" },
      { ...base, id: "d", assignee_id: "me", status: "cancelled" },
      { ...base, id: "e", assignee_id: "me", progress: 100 },
      { ...base, id: "f", assignee_id: "me", deleted_at: "2026-12-01T00:00:00Z" },
      { ...base, id: "g", assignee_id: "me", status: "blocked" },
    ];
    expect(selectMyOpenTasks(rows, "me").map((t) => t.id)).toEqual(["a", "g"]);
  });

  it("an item says how the task stands, and where the deadline came from", () => {
    const t = { id: "t1", title: "Pour slab", status: "in_progress", progress: 40, version: 3, end_date: "2026-12-10", updated_at: "2026-12-01T10:00:00Z" };
    const window = deadlineWindow("2026-12-09", TODAY, cal)!;
    const item = deadlineItem(t, {
      deadline: { date: "2026-12-09", source: "contract" },
      window,
      statusText: "Finishes 1 working day after its deadline",
      canReply: true,
      projectId: "p",
      projectLabel: "P1 · Tower",
      taskId: "t1",
      taskTitle: "Pour slab",
      href: "/projects/p/tasks?task=t1",
    });
    expect(item).toMatchObject({
      key: "deadline:t1",
      kind: "deadline",
      title: "Deadline coming up: “Pour slab”",
      body: "Finishes 1 working day after its deadline · Deadline from the contract",
      due: "due_soon",
      dueLabel: "Deadline in 2 working days",
      deadline: "2026-12-09",
      replyLabel: "Comment",
      canAcknowledge: true,
      stamp: "2026-12-09|due|2026-12-10",
    });
    const passed = deadlineItem(t, {
      deadline: { date: "2026-12-04", source: "task" },
      window: deadlineWindow("2026-12-04", TODAY, cal)!,
      statusText: null,
      canReply: false,
      projectId: "p",
      projectLabel: null,
      taskId: "t1",
      taskTitle: "Pour slab",
      href: null,
    });
    expect(passed).toMatchObject({ title: "Deadline passed: “Pour slab”", body: "Deadline 2026-12-04", due: "overdue", replyLabel: null });
  });

  it("an acknowledged deadline comes back when it passes or the finish moves", () => {
    const stamp = deadlineAckStamp("2026-12-09", "due_soon", "2026-12-10");
    expect(deadlineAckStamp("2026-12-09", "overdue", "2026-12-10")).not.toBe(stamp);
    expect(deadlineAckStamp("2026-12-09", "due_soon", "2026-12-11")).not.toBe(stamp);
    expect(deadlineAckStamp("2026-12-10", "due_soon", "2026-12-10")).not.toBe(stamp);
    const item = { key: "deadline:t1", kind: "deadline", id: "t1", stamp } as NeedsInputItem;
    expect(withoutAcknowledged([item], new Map([["task_deadline:t1", stamp]]))).toEqual([]);
    // A ball-in-court acknowledgement of the same task does not hide it.
    expect(withoutAcknowledged([item], new Map([["task:t1", stamp]]))).toEqual([item]);
    expect(withoutAcknowledged([item], new Map([["task_deadline:t1", "old"]]))).toEqual([item]);
  });

  it("counts deadlines in the summary and sorts them after other kinds on the same date", () => {
    const mk = (kind: NeedsInputItem["kind"], id: string) =>
      ({ key: `${kind}:${id}`, kind, id, due: "due_soon", dueMs: 1, blocking: false, createdAt: "" }) as NeedsInputItem;
    const sorted = sortNeedsInput([mk("deadline", "a"), mk("ball", "b")]);
    expect(sorted.map((i) => i.kind)).toEqual(["ball", "deadline"]);
    expect(summarizeNeedsInput(sorted).byKind.deadline).toBe(1);
  });
});
