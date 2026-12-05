import { describe, expect, it } from "vitest";

import {
  atRiskReason,
  buildTimeline,
  currentPulse,
  describeDependencyDiff,
  describeTaskAudit,
  filterTimeline,
  keyDecisions,
  latestPulse,
  linkLabel,
  pulseSetsAtRisk,
  threadComments,
  threadRootId,
  timelineCounts,
  type TaskAuditRow,
} from "@/modules/tasks/activity";
import type { InputRequest } from "@/modules/input-requests/model";
import type {
  TaskComment,
  TaskDateChange,
  TaskStatusEvent,
  TaskStatusUpdate,
} from "@/modules/tasks/store";

const T = (min: number) => new Date(Date.UTC(2026, 11, 5, 12, min)).toISOString();

function comment(id: string, min: number, extra: Partial<TaskComment> = {}): TaskComment {
  return {
    id,
    task_id: "task-1",
    author_id: "u1",
    author_name: "Ann",
    body: `body ${id}`,
    mentions: [],
    created_at: T(min),
    ...extra,
  };
}

function pulse(id: string, min: number, p: TaskStatusUpdate["pulse"]): TaskStatusUpdate {
  return {
    id,
    org_id: "org",
    project_id: "p",
    task_id: "task-1",
    pulse: p,
    summary: `summary ${id}`,
    author_id: "u1",
    author_name: "Ann",
    created_at: T(min),
  };
}

function dateChange(id: string, min: number): TaskDateChange {
  return {
    id,
    org_id: "org",
    project_id: "p",
    task_id: "task-1",
    old_start: "2026-12-01",
    old_due: "2026-12-05",
    new_start: "2026-12-03",
    new_due: "2026-12-09",
    reason: "Levelled: Crew A over-allocated",
    source: "what-if",
    changed_by: "u1",
    changed_by_name: "Ann",
    changed_at: T(min),
  };
}

function statusEvent(id: string, min: number): TaskStatusEvent {
  return {
    id,
    org_id: "org",
    project_id: "p",
    task_id: "task-1",
    from_status: "todo",
    to_status: "in_progress",
    changed_at: T(min),
    changed_by: "u1",
    changed_by_name: "Ann",
  };
}

function audit(extra: Partial<TaskAuditRow>): TaskAuditRow {
  return {
    id: "a1",
    occurred_at: T(30),
    actor_name: "Ann",
    action: "task.update",
    source: "change",
    changed_fields: [],
    before_data: null,
    after_data: null,
    ...extra,
  };
}

describe("threads", () => {
  it("nests replies one level under their top comment, oldest reply first", () => {
    const threads = threadComments([
      comment("c1", 1),
      comment("r2", 5, { parent_id: "c1" }),
      comment("r1", 3, { parent_id: "c1" }),
      comment("c2", 2),
    ]);
    expect(threads.map((t) => t.comment.id)).toEqual(["c1", "c2"]);
    expect(threads[0]!.replies.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(threads[0]!.lastActivity).toBe(T(5));
    expect(threads[1]!.replies).toEqual([]);
  });

  it("files a reply to a reply under the same top comment", () => {
    const rows = [
      comment("c1", 1),
      comment("r1", 2, { parent_id: "c1" }),
      comment("r2", 3, { parent_id: "r1" }),
    ];
    expect(threadRootId(rows, "r2")).toBe("c1");
    expect(threadRootId(rows, "c1")).toBe("c1");
    expect(threadRootId(rows, "missing")).toBe("missing");
    const threads = threadComments(rows);
    expect(threads).toHaveLength(1);
    expect(threads[0]!.replies.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("shows a reply whose parent is gone on its own, and survives a parent loop", () => {
    const threads = threadComments([
      comment("orphan", 1, { parent_id: "deleted" }),
      comment("a", 2, { parent_id: "b" }),
      comment("b", 3, { parent_id: "a" }),
    ]);
    const ids = threads.flatMap((t) => [t.comment.id, ...t.replies.map((r) => r.id)]);
    expect(ids.sort()).toEqual(["a", "b", "orphan"]);
    expect(threads.find((t) => t.comment.id === "orphan")!.replies).toEqual([]);
  });
});

describe("key decisions", () => {
  it("lists pinned comments and replies, most recently pinned first", () => {
    const rows = [
      comment("c1", 1, { pinned_at: T(10), pinned_by: "u2", pinned_by_name: "Bo" }),
      comment("c2", 2),
      comment("r1", 3, { parent_id: "c2", pinned_at: T(20) }),
    ];
    expect(keyDecisions(rows).map((c) => c.id)).toEqual(["r1", "c1"]);
    expect(keyDecisions([comment("x", 1)])).toEqual([]);
  });
});

describe("timeline merge", () => {
  const activity = {
    comments: [comment("c1", 1), comment("r1", 40, { parent_id: "c1" }), comment("c2", 20)],
    dateChanges: [dateChange("d1", 10)],
    statusEvents: [statusEvent("s1", 30)],
    statusUpdates: [pulse("p1", 35, "at_risk")],
    changes: [{ id: "a1", at: T(25), actor_name: "Ann", title: "Changed priority", details: [] }],
  };

  it("interleaves people and schedule history, newest first; a new reply lifts its thread", () => {
    const items = buildTimeline(activity);
    expect(items.map((i) => i.id)).toEqual([
      "comment-c1", // reply at :40
      "pulse-p1", // :35
      "status-s1", // :30
      "change-a1", // :25
      "comment-c2", // :20
      "date-d1", // :10
    ]);
  });

  it("keeps a fixed order for items at the same moment", () => {
    const items = buildTimeline({
      comments: [comment("c1", 5)],
      dateChanges: [dateChange("d1", 5)],
      statusEvents: [statusEvent("s1", 5)],
      statusUpdates: [pulse("p1", 5, "on_track")],
      changes: [{ id: "a1", at: T(5), actor_name: null, title: "x", details: [] }],
    });
    expect(items.map((i) => i.kind)).toEqual(["pulse", "thread", "date", "status", "change"]);
  });

  it("filters to comments or changes; a pulse counts as both", () => {
    const items = buildTimeline(activity);
    expect(filterTimeline(items, "comments").map((i) => i.kind)).toEqual(["thread", "pulse", "thread"]);
    expect(filterTimeline(items, "changes").map((i) => i.kind)).toEqual(["pulse", "status", "change", "date"]);
    expect(filterTimeline(items, "all")).toHaveLength(6);
    expect(timelineCounts(items)).toEqual({ all: 6, comments: 3, changes: 4 });
  });

  it("places input requests at their latest change, with the people items", () => {
    const req = (id: string, extra: Partial<InputRequest>): InputRequest => ({
      id,
      org_id: "org",
      project_id: "p",
      task_id: "task-1",
      from_user_id: "u1",
      from_name: "Ann",
      to_user_id: "u2",
      to_name: "Bo",
      question: "Which mix?",
      deadline: "2026-12-08",
      blocking: true,
      status: "open",
      answer: null,
      pulse_id: null,
      notification_id: null,
      created_at: T(5),
      updated_at: T(5),
      answered_at: null,
      acknowledged_at: null,
      cancelled_at: null,
      cancelled_by_name: null,
      ...extra,
    });
    const items = buildTimeline({
      ...activity,
      inputRequests: [
        req("q1", {}),
        req("q2", { status: "answered", answer: "32 MPa", answered_at: T(45) }),
      ],
    });
    expect(items.map((i) => i.id).slice(0, 2)).toEqual(["request-q2", "comment-c1"]);
    expect(items.at(-1)?.id).toBe("request-q1");
    expect(filterTimeline(items, "comments").map((i) => i.kind)).toEqual(["request", "thread", "pulse", "thread", "request"]);
    expect(filterTimeline(items, "changes").some((i) => i.kind === "request")).toBe(false);
    // Same moment as a pulse: the request comes first.
    const tie = buildTimeline({
      comments: [],
      dateChanges: [],
      statusEvents: [],
      statusUpdates: [pulse("p1", 5, "blocked")],
      changes: [],
      inputRequests: [req("q1", {})],
    });
    expect(tie.map((i) => i.kind)).toEqual(["request", "pulse"]);
  });

  it("is empty with nothing recorded", () => {
    expect(
      buildTimeline({ comments: [], dateChanges: [], statusEvents: [], statusUpdates: [], changes: [] })
    ).toEqual([]);
  });
});

describe("status pulse store rules", () => {
  it("At risk and Blocked set the at-risk flag; On track clears it", () => {
    expect(pulseSetsAtRisk("at_risk")).toBe(true);
    expect(pulseSetsAtRisk("blocked")).toBe(true);
    expect(pulseSetsAtRisk("on_track")).toBe(false);
  });

  it("picks the newest pulse", () => {
    expect(latestPulse([])).toBeNull();
    expect(latestPulse([pulse("a", 1, "on_track"), pulse("b", 9, "blocked"), pulse("c", 4, "at_risk")])?.id).toBe("b");
  });

  it("shows the latest pulse while the flag agrees with it", () => {
    expect(currentPulse({ at_risk: true }, pulse("p", 1, "blocked"))).toMatchObject({
      pulse: "blocked",
      source: "pulse",
    });
    expect(currentPulse({ at_risk: false }, pulse("p", 1, "on_track"))).toMatchObject({
      pulse: "on_track",
      source: "pulse",
    });
    expect(currentPulse({ at_risk: null }, pulse("p", 1, "on_track"))?.pulse).toBe("on_track");
  });

  it("follows the flag when it moved after the pulse", () => {
    // A late delivery flagged the task after someone said On track.
    expect(currentPulse({ at_risk: true }, pulse("p", 1, "on_track"))).toMatchObject({
      pulse: "at_risk",
      source: "flag",
    });
    // Flagged with no pulse at all.
    expect(currentPulse({ at_risk: true }, null)).toMatchObject({ pulse: "at_risk", source: "flag", update: null });
    // Flag cleared some other way: no stale At risk pill, and no invented On track.
    expect(currentPulse({ at_risk: false }, pulse("p", 1, "at_risk"))).toBeNull();
    expect(currentPulse({ at_risk: false }, null)).toBeNull();
  });
  it("says why a flagged task is at risk (badge and Gantt hover card)", () => {
    expect(atRiskReason({ at_risk: true }, pulse("p", 1, "at_risk"))).toBe("status pulse");
    expect(atRiskReason({ at_risk: true }, pulse("p", 1, "blocked"))).toBe("blocked (status pulse)");
    // Flag set after an On track pulse, or with no pulse: the late delivery.
    expect(atRiskReason({ at_risk: true }, pulse("p", 1, "on_track"))).toBe("late delivery");
    expect(atRiskReason({ at_risk: true }, null)).toBe("late delivery");
    // Not flagged: nothing to explain, whatever the last pulse said.
    expect(atRiskReason({ at_risk: false }, pulse("p", 1, "at_risk"))).toBeNull();
    expect(atRiskReason({ at_risk: null }, null)).toBeNull();
  });
});

describe("audit rows in words", () => {
  const titles: Record<string, string> = { a: "Excavate", b: "Pour slab", c: "Cure" };
  const titleOf = (id: string) => titles[id] ?? null;

  it("describes a field update with before and after", () => {
    const c = describeTaskAudit(
      audit({
        changed_fields: ["priority", "version", "updated_at", "progress", "description"],
        before_data: { priority: "medium", progress: 10, description: "old" },
        after_data: { priority: "high", progress: 40, description: "new" },
      })
    );
    expect(c?.title).toBe("Changed priority, progress and 1 more");
    expect(c?.details).toEqual(["Priority: medium → high", "Progress: 10% → 40%", "Description changed"]);
    expect(c).toMatchObject({ id: "a1", actor_name: "Ann", at: T(30) });
  });

  it("drops rows the timeline shows another way, and non-history rows", () => {
    // Only status / dates / bookkeeping fields: status events and date changes cover them.
    expect(
      describeTaskAudit(audit({ changed_fields: ["status", "version", "updated_at", "start_date", "end_date"] }))
    ).toBeNull();
    for (const action of ["task.dates_changed", "task.permission_denied", "task.status_pulse", "task.create", "task.commented"]) {
      expect(describeTaskAudit(audit({ action, changed_fields: ["priority"] })), action).toBeNull();
    }
    // Domain-event echoes and auth rows.
    expect(describeTaskAudit(audit({ source: "event", changed_fields: ["priority"] }))).toBeNull();
    expect(describeTaskAudit(audit({ source: "system", changed_fields: ["priority"] }))).toBeNull();
  });

  it("spells out predecessor changes by task name", () => {
    expect(
      describeDependencyDiff(
        [
          { depends_on_task_id: "a", type: "FS", lag_days: 0 },
          { depends_on_task_id: "b", type: "FS", lag_days: 0 },
        ],
        [
          { depends_on_task_id: "a", type: "SS", lag_days: 2 },
          { depends_on_task_id: "c", type: "FF", lag_days: -3 },
        ],
        titleOf
      )
    ).toEqual(["“Excavate”: FS → SS+2d", "Added “Cure” (FF−3d)", "Removed “Pour slab”"]);
    const row = describeTaskAudit(
      audit({
        action: "task.dependencies_changed",
        before_data: { dependencies: [] },
        after_data: { dependencies: [{ depends_on_task_id: "zzz", type: null, lag_days: null }] },
      }),
      titleOf
    );
    expect(row).toMatchObject({ title: "Changed predecessors", details: ["Added “a removed task” (FS)"] });
  });

  it("describes assignee, ball in court, overdue, override and resources rows", () => {
    expect(
      describeTaskAudit(
        audit({
          action: "assignee_changed",
          source: "action",
          before_data: { assignee_name: null },
          after_data: { assignee_name: "Bo" },
        })
      )
    ).toMatchObject({ title: "Changed the assignee", details: ["Unassigned → Bo"] });
    expect(
      describeTaskAudit(
        audit({ action: "task.ball_in_court_changed", before_data: {}, after_data: { ball_in_court_name: "Cy" } })
      )?.details
    ).toEqual(["Assignee → Cy"]);
    expect(
      describeTaskAudit(audit({ action: "task.overdue_flagged", after_data: { overdue_flag_reason: "No crew" } }))
    ).toMatchObject({ title: "Marked overdue", details: ["“No crew”"] });
    expect(describeTaskAudit(audit({ action: "task.overdue_flag_cleared" }))?.title).toBe("Cleared the overdue flag");
    expect(
      describeTaskAudit(
        audit({ action: "task.dependency_override", after_data: { status: "in_progress", reason: "Client asked" } })
      )?.details
    ).toEqual(["Moved to In progress", "“Client asked”"]);
    expect(
      describeTaskAudit(
        audit({
          action: "task.resources_changed",
          after_data: { assignments: [{ resource_name: "Crew A", units: 1.5 }] },
        })
      )
    ).toMatchObject({ title: "Changed resources", details: ["Crew A at 150%"] });
    expect(describeTaskAudit(audit({ action: "task.delete" }))?.title).toBe("Deleted the task");
  });

  it("names an unknown action in words", () => {
    expect(describeTaskAudit(audit({ action: "task.wbs_renumbered" }))?.title).toBe("Wbs renumbered");
  });

  it("labels links with lag and lead", () => {
    expect(linkLabel("FS", 0)).toBe("FS");
    expect(linkLabel(null, 2)).toBe("FS+2d");
    expect(linkLabel("SS", -3)).toBe("SS−3d");
  });
});
