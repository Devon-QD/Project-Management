import { describe, expect, it } from "vitest";

import {
  capLiveDrafts,
  coalesceLiveDrafts,
  keysForLiveEvents,
  latestLiveEventPerTopic,
  LIVE_MAX_EVENTS_PER_FLUSH,
  LIVE_MAX_EVENTS_PER_SEC,
  LIVE_PUBLISH_COALESCE_MS,
  takeLiveEvent,
} from "@/lib/live/coalesce";
import {
  liveFlushShouldPublish,
  liveOpsShouldNotify,
  pendingLiveUserWrite,
} from "@/lib/persistence/sync";
import { persistGlobal, touch } from "@/lib/persistence/state";
import { eventsFromOps } from "@/lib/live/publish";
import {
  type LiveEvent,
  parseLiveEvent,
  projectIdFromRow,
  topicFromCollection,
} from "@/lib/live/types";
import { addCostEntry, updateCostEntry } from "@/modules/budget/cost-entries";
import { listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import { createPR, updatePR } from "@/modules/procurement/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { changeTaskDates, createTask } from "@/modules/tasks/store";
import { isStaleStamp, isStaleVersion } from "@/lib/live/conflict";

describe("live topics", () => {
  it("maps collections onto schedule/procurement/field/budget/my-work", () => {
    expect(topicFromCollection("tasks")).toBe("schedule");
    expect(topicFromCollection("procurement_packages")).toBe("procurement");
    expect(topicFromCollection("punch_items")).toBe("field");
    expect(topicFromCollection("budget_lines")).toBe("budget");
    expect(topicFromCollection("daily_logs")).toBe("field");
    expect(topicFromCollection("user_sessions")).toBe("my-work");
    expect(topicFromCollection("users")).toBe("my-work");
    expect(topicFromCollection("unknown")).toBeNull();
  });

  it("reads project_id from a row", () => {
    expect(projectIdFromRow({ project_id: "p1" })).toBe("p1");
    expect(projectIdFromRow({ id: "p1" }, "id")).toBe("p1");
    expect(projectIdFromRow(null)).toBeNull();
  });

  it("parses a notify payload and rejects junk", () => {
    expect(
      parseLiveEvent({
        seq: 9,
        orgId: "o",
        projectId: "p",
        topic: "schedule",
        entityType: "task",
        entityId: "t",
        actorId: "u",
      })
    ).toMatchObject({ seq: 9, topic: "schedule", projectId: "p" });
    expect(parseLiveEvent({ seq: 1, topic: "nope" })).toBeNull();
    expect(parseLiveEvent(null)).toBeNull();
  });

  it("emits my-work alongside a project write", () => {
    const events = eventsFromOps(
      [
        {
          kind: "upsert",
          spec: { key: "tasks", entityType: "task", projectField: "project_id" },
          id: "t1",
          row: { org_id: "o1", project_id: "p1" },
        },
      ],
      "actor-1"
    );
    expect(events.map((e) => e.topic).sort()).toEqual(["my-work", "schedule"]);
    expect(events.every((e) => e.projectId === "p1")).toBe(true);
  });

  it("sends meeting-note saves to the notes pane only (no page refreshes)", () => {
    expect(topicFromCollection("meeting_notes")).toBe("notes");
    expect(topicFromCollection("meeting_note_task_links")).toBe("notes");
    const events = eventsFromOps(
      [
        {
          kind: "upsert",
          spec: { key: "meeting_notes", entityType: "meeting_note", projectField: "project_id" },
          id: "n1",
          row: { org_id: "o1", project_id: "p1" },
        },
      ],
      "actor-1"
    );
    expect(events.map((e) => e.topic)).toEqual(["notes"]);
    expect(events[0]?.projectId).toBe("p1");
  });

  it("coalesces a schedule tick to one schedule + one my-work event", () => {
    const events = eventsFromOps(
      ["t1", "t2", "t3"].map((id) => ({
        kind: "upsert",
        spec: { key: "tasks", entityType: "task", projectField: "project_id" },
        id,
        row: { org_id: "o1", project_id: "p1" },
      })),
      "actor-1"
    );
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.topic).sort()).toEqual(["my-work", "schedule"]);
    expect(events.every((e) => e.projectId === "p1")).toBe(true);
  });

  it("caps overflow drafts to a topic-wide refresh without dropping topics", () => {
    const drafts = Array.from({ length: LIVE_MAX_EVENTS_PER_FLUSH + 5 }, (_, i) => ({
      orgId: "o1",
      projectId: `p${i}`,
      topic: "schedule" as const,
      entityType: "task",
      entityId: `t${i}`,
      actorId: "a",
    }));
    const capped = capLiveDrafts(drafts);
    expect(capped.length).toBeLessThanOrEqual(LIVE_MAX_EVENTS_PER_FLUSH);
    expect(capped.some((d) => d.topic === "schedule" && d.projectId === null)).toBe(
      true
    );
    const coalesced = coalesceLiveDrafts(drafts);
    expect(coalesced.length).toBeLessThanOrEqual(LIVE_MAX_EVENTS_PER_FLUSH);
  });

  it("merges LISTEN keys and keeps the latest event per topic", () => {
    const batch = [
      {
        seq: 1,
        orgId: "o",
        projectId: "p1",
        topic: "schedule" as const,
        entityType: "task",
        entityId: "t1",
        actorId: null,
      },
      {
        seq: 2,
        orgId: "o",
        projectId: "p1",
        topic: "schedule" as const,
        entityType: "task",
        entityId: "t2",
        actorId: null,
      },
      {
        seq: 3,
        orgId: "o",
        projectId: "p1",
        topic: "my-work" as const,
        entityType: "task",
        entityId: "t2",
        actorId: null,
      },
    ];
    const latest = latestLiveEventPerTopic(batch);
    expect(latest).toHaveLength(2);
    expect(latest.find((e) => e.topic === "schedule")?.seq).toBe(2);
    expect(latest.find((e) => e.topic === "my-work")?.seq).toBe(3);
    expect(keysForLiveEvents(batch).has("tasks")).toBe(true);
    expect(keysForLiveEvents(batch).has("mentions")).toBe(true);
    expect(keysForLiveEvents(batch).has("notifications")).toBe(true);
    expect(keysForLiveEvents(batch).has("task_comments")).toBe(true);
  });

  it("sends a save that lands beside a sign-in before the later event", () => {
    const at = (seq: number, topic: LiveEvent["topic"], projectId: string | null) => ({
      seq, orgId: "o", projectId, topic, entityType: "task", entityId: "t", actorId: null,
    });
    // Sign-in (my-work), then a task save (schedule + my-work) in one batch.
    const sent = latestLiveEventPerTopic([at(5, "my-work", null), at(6, "schedule", "p"), at(7, "my-work", "p")]);
    expect(sent.map((e) => e.seq)).toEqual([6, 7]);
  });

  it("acts on a save that arrives after a newer event for something else, once", () => {
    const seen = new Map<string, number>();
    const save = { seq: 6, topic: "schedule", projectId: "p" } as const;
    expect(takeLiveEvent(seen, 4, { seq: 7, topic: "my-work", projectId: null })).toBe(true);
    expect(takeLiveEvent(seen, 4, save)).toBe(true);
    expect(takeLiveEvent(seen, 4, save)).toBe(false);
    // Already in the page when the stream opened.
    expect(takeLiveEvent(seen, 9, { ...save, seq: 9 })).toBe(false);
  });

  it("caps notify volume so a schedule tick storm cannot run unbounded", () => {
    expect(LIVE_MAX_EVENTS_PER_SEC).toBeLessThanOrEqual(8);
    expect(LIVE_PUBLISH_COALESCE_MS).toBeGreaterThanOrEqual(250);
  });

  it("does not LISTEN/NOTIFY on persist ticks — only on user-save flushes", () => {
    expect(liveFlushShouldPublish({ live: false })).toBe(false);
    expect(liveFlushShouldPublish()).toBe(true);
    expect(liveFlushShouldPublish({})).toBe(true);
  });

  it("request after() publishes live for task writes, not session ticks", () => {
    const g = persistGlobal();
    g.touched.clear();
    expect(pendingLiveUserWrite()).toBe(false);
    touch("user_sessions");
    expect(pendingLiveUserWrite()).toBe(false);
    g.touched.clear();
    touch("tasks");
    expect(pendingLiveUserWrite()).toBe(true);
    g.touched.clear();
  });

  it("date save marks tasks dirty so other sessions get LISTEN/NOTIFY", () => {
    const g = persistGlobal();
    g.touched.clear();
    const project = createProjectFromWizard({
      org_id: "org-1",
      name: "Save notify",
      creator: { id: "u1", name: "Pat" },
    }).project;
    const task = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Mobilisation",
      start_date: "2026-01-06",
      end_date: "2026-01-10",
    });
    g.touched.clear();
    const res = changeTaskDates({
      taskId: task.id,
      start_date: "2026-01-06",
      end_date: "2026-01-11",
      reason: "QA save-only refresh",
      source: "table",
      actor: { id: "u1", name: "Pat" },
      expectedVersion: task.version,
    });
    expect(res.ok).toBe(true);
    expect(g.touched.has("tasks")).toBe(true);
    expect(pendingLiveUserWrite()).toBe(true);
    g.touched.clear();
  });

  it("NOTIFY on user-touched schedule ops even if the persist tick asked for live:false", () => {
    expect(
      liveOpsShouldNotify(
        [{ spec: { key: "tasks" } }],
        false
      )
    ).toBe(true);
    expect(
      liveOpsShouldNotify([{ spec: { key: "user_sessions" } }], false)
    ).toBe(false);
    expect(liveOpsShouldNotify([], true)).toBe(false);
    expect(liveOpsShouldNotify([{ spec: { key: "tasks" } }], true)).toBe(true);
  });
});

describe("schedule date conflicts", () => {
  it("does not last-write-wins when the version is stale", () => {
    const project = createProjectFromWizard({
      org_id: "org-1",
      name: "Conflict dates",
      creator: { id: "u1", name: "Pat" },
    }).project;
    const task = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Pour",
      start_date: "2026-12-01",
      end_date: "2026-12-05",
    });
    const originalVersion = task.version;
    const first = changeTaskDates({
      taskId: task.id,
      start_date: "2026-12-02",
      end_date: "2026-12-06",
      reason: "Supplier A",
      source: "gantt",
      actor: { id: "u1", name: "Pat" },
      expectedVersion: originalVersion,
    });
    expect(first.ok).toBe(true);
    const stale = changeTaskDates({
      taskId: task.id,
      start_date: "2026-12-08",
      end_date: "2026-12-12",
      reason: "Supplier B",
      source: "gantt",
      actor: { id: "u2", name: "Alex" },
      expectedVersion: originalVersion,
    });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.error).toBe("conflict");
    expect(stale.task?.start_date).toBe("2026-12-02");
    expect(stale.task?.end_date).toBe("2026-12-06");
  });
});

describe("budget line stamps", () => {
  it("changes updated_at so a stale expected stamp conflicts", () => {
    const project = createProjectFromWizard({
      org_id: "org-1",
      name: "Conflict budget",
      creator: { id: "u1", name: "Pat" },
    }).project;
    const code = listCostCodes()[0];
    if (!code) throw new Error("need a cost code");
    const line = upsertBudgetLine({
      org_id: "org-1",
      project_id: project.id,
      cost_code_id: code.id,
      original_amount_base: 100,
    });
    line.updated_at = "2020-01-01T00:00:00.000Z";
    const next = upsertBudgetLine({
      org_id: "org-1",
      project_id: project.id,
      cost_code_id: code.id,
      original_amount_base: 250,
    });
    expect(next.updated_at).not.toBe("2020-01-01T00:00:00.000Z");
    expect(next.original_amount_base).toBe(250);
    expect(isStaleStamp(next.updated_at, "2020-01-01T00:00:00.000Z")).toBe(true);
  });
});

describe("procurement and cost stamps", () => {
  it("stamps a PR so a stale expected_updated_at would conflict", () => {
    const project = createProjectFromWizard({
      org_id: "org-1",
      name: "Conflict PR",
      creator: { id: "u1", name: "Pat" },
    }).project;
    const codes = listCostCodes();
    const pr = createPR({
      org_id: "org-1",
      project_id: project.id,
      title: "Steel",
      requested_by: "u1",
      items: [
        {
          id: "i1",
          description: "Rebar",
          qty: 1,
          unit: "t",
          cost_code_id: codes[0]!.id,
          est_unit_price_base: 100,
        },
      ],
    });
    expect(pr.updated_at).toBeTruthy();
    pr.updated_at = "2020-01-01T00:00:00.000Z";
    const next = updatePR(pr.id, { title: "Steel revised" });
    expect(next?.updated_at).toBeTruthy();
    expect(next?.updated_at).not.toBe("2020-01-01T00:00:00.000Z");
    expect(isStaleStamp(next?.updated_at, "2020-01-01T00:00:00.000Z")).toBe(true);
  });

  it("stamps a cost entry so a stale expected_updated_at would conflict", () => {
    const project = createProjectFromWizard({
      org_id: "org-1",
      name: "Conflict cost",
      creator: { id: "u1", name: "Pat" },
    }).project;
    const code = listCostCodes()[0]!;
    const entry = addCostEntry({
      org_id: "org-1",
      project_id: project.id,
      cost_code_id: code.id,
      amount_base: 50,
      description: "Concrete",
      entry_date: "2026-11-27",
      po_id: null,
    });
    entry.updated_at = "2020-01-01T00:00:00.000Z";
    const next = updateCostEntry(entry.id, { description: "Concrete pour" });
    expect(next?.updated_at).toBeTruthy();
    expect(next?.updated_at).not.toBe("2020-01-01T00:00:00.000Z");
    expect(isStaleStamp(next?.updated_at, "2020-01-01T00:00:00.000Z")).toBe(true);
  });

  it("does not last-write-wins successor date shifts on a stale version", () => {
    const project = createProjectFromWizard({
      org_id: "org-1",
      name: "Conflict successors",
      creator: { id: "u1", name: "Pat" },
    }).project;
    const a = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "A",
      start_date: "2026-12-01",
      end_date: "2026-12-05",
    });
    const staleVersion = a.version;
    const first = changeTaskDates({
      taskId: a.id,
      start_date: "2026-12-02",
      end_date: "2026-12-06",
      reason: "A moved",
      source: "table",
      actor: { id: "u1", name: "Pat" },
      expectedVersion: staleVersion,
    });
    expect(first.ok).toBe(true);
    expect(isStaleVersion(first.ok ? first.task.version : 0, staleVersion)).toBe(
      true
    );
    const stale = changeTaskDates({
      taskId: a.id,
      start_date: "2026-12-10",
      end_date: "2026-12-14",
      reason: "shifted after predecessor",
      source: "dependency",
      actor: { id: "u2", name: "Alex" },
      expectedVersion: staleVersion,
    });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.error).toBe("conflict");
    expect(stale.task?.start_date).toBe("2026-12-02");
  });
});
