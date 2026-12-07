import { beforeEach, describe, expect, it, vi } from "vitest";

const session = {
  sub: "user-1",
  email: "pm@example.com",
  full_name: "Pat Manager",
  org_id: "org-1",
  role_name: "Project Manager",
  status: "active",
};

const { audit, events, mentions, deniedKeys } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  mentions: [] as Record<string, unknown>[],
  deniedKeys: new Set<string>(),
}));

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => session,
}));
vi.mock("@/lib/permissions/check", () => {
  class PermissionDeniedError extends Error {
    readonly code = "PERMISSION_DENIED" as const;
  }
  return {
    PermissionDeniedError,
    requirePermission: async (_s: unknown, key: string) => {
      if (deniedKeys.has(key)) throw new PermissionDeniedError(`Permission denied: ${key}`);
    },
  };
});
vi.mock("@/lib/audit/log", () => ({
  logAudit: async (row: Record<string, unknown>) => {
    audit.push(row);
  },
}));
vi.mock("@/lib/events/emit", () => ({
  emitEvent: async (row: Record<string, unknown>) => {
    events.push(row);
  },
}));
vi.mock("@/modules/notifications/engine", () => ({
  notifyTaskUpdated: async () => {},
}));
vi.mock("@/modules/mentions/service", () => ({
  processMentions: async (row: Record<string, unknown>) => {
    mentions.push(row);
    return [];
  },
}));

import { createProjectFromWizard } from "@/modules/projects/store";
import { addCommentAction, setTaskDependenciesAction } from "@/modules/tasks/actions";
import {
  getTaskActivityAction,
  postStatusPulseAction,
  setCommentPinnedAction,
} from "@/modules/tasks/activity-actions";
import {
  createTask,
  getComment,
  getOpenEpisode,
  getTask,
  listComments,
  listStatusUpdates,
  listTaskEpisodes,
  patchEpisode,
  updateTask,
} from "@/modules/tasks/store";

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

function setup() {
  const project = createProjectFromWizard({
    org_id: "org-1",
    name: "Command drawer test",
    creator: { id: "user-1", name: "Pat Manager" },
  }).project;
  const task = createTask({
    org_id: "org-1",
    project_id: project.id,
    title: "Pour slab",
    start_date: "2026-12-01",
    end_date: "2026-12-05",
  });
  return { project, task };
}

async function comment(taskId: string, body: string, parentId?: string) {
  const res = await addCommentAction(
    form({ task_id: taskId, body, ...(parentId ? { parent_id: parentId } : {}) })
  );
  if (!res.ok) throw new Error(`comment failed: ${JSON.stringify(res)}`);
  return res.comment;
}

beforeEach(() => {
  audit.length = 0;
  events.length = 0;
  mentions.length = 0;
  deniedKeys.clear();
  session.sub = "user-1";
  session.full_name = "Pat Manager";
});

describe("threaded replies", () => {
  it("stores a reply against its comment and notifies its mentions like a comment", async () => {
    const { task } = setup();
    const top = await comment(task.id, "Pour on Friday?");
    const reply = await comment(task.id, "Yes — @[Bo Builder](user-2) books the pump", top.id);
    expect(reply.parent_id).toBe(top.id);
    expect(top.parent_id ?? null).toBeNull();
    expect(reply.mentions).toEqual(["user-2"]);
    const replyMention = mentions.find((m) => m.source_id === reply.id);
    expect(replyMention).toMatchObject({
      source_type: "task_comment",
      parent_type: "task",
      parent_id: task.id,
      text: reply.body,
    });
    expect(audit.find((a) => a.entity_id === reply.id)).toMatchObject({
      action: "reply",
      entity_type: "task_comment",
      after_data: { task_id: task.id, parent_id: top.id, mentions: ["user-2"] },
    });
    expect(events.find((e) => e.event_key === "task.commented" && (e.payload as { parent_id?: string }).parent_id === top.id)).toBeTruthy();
  });

  it("keeps nesting one level deep: a reply to a reply joins the thread", async () => {
    const { task } = setup();
    const top = await comment(task.id, "Question");
    const r1 = await comment(task.id, "Answer", top.id);
    const r2 = await comment(task.id, "Follow-up", r1.id);
    expect(r2.parent_id).toBe(top.id);
  });

  it("refuses a reply to a comment on another task", async () => {
    const { project, task } = setup();
    const other = createTask({ org_id: "org-1", project_id: project.id, title: "Other" });
    const elsewhere = await comment(other.id, "Elsewhere");
    const res = await addCommentAction(form({ task_id: task.id, body: "Hi", parent_id: elsewhere.id }));
    expect(res.ok).toBe(false);
    expect(listComments(task.id)).toHaveLength(0);
  });

  it("keeps comments and replies read-only for people without a writing seat", async () => {
    const { task } = setup();
    const top = await comment(task.id, "Question");
    session.sub = "user-outsider";
    const res = await addCommentAction(form({ task_id: task.id, body: "Me too", parent_id: top.id }));
    expect(res).toMatchObject({ ok: false, error: "permission" });
    expect(listComments(task.id)).toHaveLength(1);
  });
});

describe("pin as key decision", () => {
  it("pins and unpins, audited on the comment, and is idempotent", async () => {
    const { task } = setup();
    const c = await comment(task.id, "Use the 32 MPa mix");
    audit.length = 0;
    const pinned = await setCommentPinnedAction({ commentId: c.id, pinned: true });
    expect(pinned.ok).toBe(true);
    expect(getComment(c.id)).toMatchObject({ pinned_by: "user-1", pinned_by_name: "Pat Manager" });
    expect(getComment(c.id)?.pinned_at).toBeTruthy();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "pinned",
      entity_type: "task_comment",
      entity_id: c.id,
      project_id: task.project_id,
      before_data: { pinned: false },
    });
    expect(events.at(-1)).toMatchObject({ event_key: "task.decision_pinned", entity_id: task.id });

    const again = await setCommentPinnedAction({ commentId: c.id, pinned: true });
    expect(again).toMatchObject({ ok: true, unchanged: true });
    expect(audit).toHaveLength(1);

    const unpinned = await setCommentPinnedAction({ commentId: c.id, pinned: false });
    expect(unpinned.ok).toBe(true);
    expect(getComment(c.id)?.pinned_at ?? null).toBeNull();
    expect(audit.at(-1)).toMatchObject({ action: "unpinned" });
  });

  it("can pin a reply", async () => {
    const { task } = setup();
    const top = await comment(task.id, "Which mix?");
    const reply = await comment(task.id, "Decided: 32 MPa", top.id);
    expect((await setCommentPinnedAction({ commentId: reply.id, pinned: true })).ok).toBe(true);
    expect(getComment(reply.id)?.pinned_at).toBeTruthy();
  });

  it("needs edit rights on the task", async () => {
    const { task } = setup();
    const c = await comment(task.id, "Decision");
    deniedKeys.add("tasks.edit");
    const res = await setCommentPinnedAction({ commentId: c.id, pinned: true });
    expect(res).toMatchObject({ ok: false, error: "permission" });
    expect(getComment(c.id)?.pinned_at ?? null).toBeNull();
    expect(audit.some((a) => a.action === "pinned")).toBe(false);
  });

  it("reports a missing comment and rejects bad input", async () => {
    expect(
      await setCommentPinnedAction({ commentId: crypto.randomUUID(), pinned: true })
    ).toMatchObject({ ok: false, error: "not_found" });
    expect(await setCommentPinnedAction({ commentId: "nope", pinned: true })).toMatchObject({
      ok: false,
      error: "invalid",
    });
  });
});

/** Far enough ahead to stay valid whenever the suite runs. */
const LATER = "2099-03-31";

describe("health (status pulse, 1.46.0 episodes)", () => {
  it("At risk opens an episode, stores the note and turns the at-risk flag on (version checked, audited)", async () => {
    const { task } = setup();
    const v = task.version;
    const res = await postStatusPulseAction({
      taskId: task.id,
      version: v,
      pulse: "at_risk",
      summary: "  Steel slipped two days  ",
      target: LATER,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.update).toMatchObject({
      task_id: task.id,
      project_id: task.project_id,
      pulse: "at_risk",
      summary: "Steel slipped two days",
      author_id: "user-1",
      author_name: "Pat Manager",
      entry_kind: "open",
      target_date: LATER,
    });
    expect(res.episode).toMatchObject({
      task_id: task.id,
      level: "at_risk",
      target: LATER,
      target_moves: 0,
      closed_on: null,
      source: "health",
      prior_status: "todo",
    });
    expect(res.update.episode_id).toBe(res.episode!.id);
    expect(getOpenEpisode(task.id)?.id).toBe(res.episode!.id);
    expect(res.task.at_risk).toBe(true);
    expect(res.task.status).toBe("todo");
    expect(res.task.version).toBe(v + 1);
    expect(listStatusUpdates(task.id).map((u) => u.id)).toEqual([res.update.id]);
    expect(audit.map((a) => [a.entity_type, a.action])).toEqual([
      ["task", "status_pulse"],
      ["task_status_update", "create"],
    ]);
    expect(audit[0]).toMatchObject({ before_data: { at_risk: false }, after_data: { at_risk: true } });
    expect(events.at(-1)).toMatchObject({
      event_key: "task.status_pulse",
      payload: { pulse: "at_risk", at_risk: true, at_risk_changed: true, entry_kind: "open" },
    });
  });

  it("opening needs a back-on-track date that is not in the past", async () => {
    const { task } = setup();
    const none = await postStatusPulseAction({ taskId: task.id, version: task.version, pulse: "blocked", summary: "No pump" });
    expect(none).toMatchObject({ ok: false, error: "invalid", message: "Pick a back-on-track date." });
    const past = await postStatusPulseAction({
      taskId: task.id,
      version: task.version,
      pulse: "at_risk",
      summary: "Rain",
      target: "2020-01-01",
    });
    expect(past).toMatchObject({ ok: false, error: "invalid" });
    const future = await postStatusPulseAction({
      taskId: task.id,
      version: task.version,
      pulse: "at_risk",
      summary: "Rain",
      since: "2099-01-01",
      target: LATER,
    });
    expect(future).toMatchObject({ ok: false, error: "invalid", message: "The start can't be in the future." });
    expect(listStatusUpdates(task.id)).toEqual([]);
    expect(getOpenEpisode(task.id)).toBeNull();
    expect(getTask(task.id)?.at_risk).toBe(false);
  });

  it("Blocked on the same episode raises the level and sets the status; On track ends it and restores the status", async () => {
    const { task } = setup();
    const started = updateTask(task.id, { status: "in_progress" });
    if (!started.ok) throw new Error("setup");
    const first = await postStatusPulseAction({
      taskId: task.id,
      version: started.task.version,
      pulse: "at_risk",
      summary: "Late steel",
      target: LATER,
    });
    if (!first.ok) throw new Error("setup");
    const blocked = await postStatusPulseAction({
      taskId: task.id,
      version: first.task.version,
      pulse: "blocked",
      summary: "Waiting on RFI 12",
    });
    if (!blocked.ok) throw new Error("blocked");
    expect(blocked.task.status).toBe("blocked");
    expect(blocked.task.at_risk).toBe(true);
    expect(blocked.episode).toMatchObject({ id: first.episode!.id, level: "blocked", target: LATER });
    expect(blocked.update.entry_kind).toBe("level");

    const note = await postStatusPulseAction({
      taskId: task.id,
      version: blocked.task.version,
      pulse: "blocked",
      summary: "Chased the engineer",
    });
    if (!note.ok) throw new Error("note");
    expect(note.update.entry_kind).toBe("note");
    expect(note.task.version).toBe(blocked.task.version);

    const back = await postStatusPulseAction({
      taskId: task.id,
      version: note.task.version,
      pulse: "on_track",
      summary: "RFI answered",
    });
    if (!back.ok) throw new Error("on_track");
    expect(back.task.at_risk).toBe(false);
    expect(back.task.status).toBe("in_progress");
    expect(back.update.entry_kind).toBe("close");
    expect(back.episode).toMatchObject({ id: first.episode!.id, close_reason: "on_track" });
    expect(back.episode!.closed_on).not.toBeNull();
    expect(getOpenEpisode(task.id)).toBeNull();
    expect(listStatusUpdates(task.id).map((u) => u.pulse)).toEqual(["on_track", "blocked", "blocked", "at_risk"]);
    expect(new Set(listStatusUpdates(task.id).map((u) => u.episode_id))).toEqual(new Set([first.episode!.id]));
  });

  it("moving the date counts a move, clears the reminder days, and needs a date not before the start", async () => {
    const { task } = setup();
    const first = await postStatusPulseAction({
      taskId: task.id,
      version: task.version,
      pulse: "at_risk",
      summary: "Late steel",
      target: "2099-01-10",
    });
    if (!first.ok) throw new Error("setup");
    patchEpisode(first.episode!.id, { heads_up_on: "2099-01-09", reminded_on: "2099-01-11", reminder_count: 1 });
    const moved = await postStatusPulseAction({
      taskId: task.id,
      version: first.task.version,
      pulse: "at_risk",
      summary: "Supplier now says the 20th",
      target: "2099-01-20",
    });
    if (!moved.ok) throw new Error("move");
    expect(moved.update).toMatchObject({ entry_kind: "target", target_date: "2099-01-20" });
    expect(moved.episode).toMatchObject({
      target: "2099-01-20",
      target_moves: 1,
      heads_up_on: null,
      reminded_on: null,
    });
    const cleared = await postStatusPulseAction({
      taskId: task.id,
      version: moved.task.version,
      pulse: "at_risk",
      summary: "No date",
      target: "",
    });
    expect(cleared).toMatchObject({ ok: false, error: "invalid", message: "Pick a back-on-track date." });
  });

  it("Blocked from the Status list opens an episode; leaving Blocked there ends it", async () => {
    const { task } = setup();
    const res = updateTask(task.id, { status: "blocked" }, task.version, {
      actor: { id: "user-1", name: "Pat Manager" },
    });
    if (!res.ok) throw new Error("blocked");
    const ep = getOpenEpisode(task.id);
    expect(ep).toMatchObject({ level: "blocked", source: "status", target: null, prior_status: "todo" });
    expect(getTask(task.id)?.at_risk).toBe(true);
    expect(listStatusUpdates(task.id)[0]).toMatchObject({ pulse: "blocked", episode_id: ep!.id, entry_kind: "open" });

    const done = updateTask(task.id, { status: "done", progress: 100 }, res.task.version, {
      actor: { id: "user-1", name: "Pat Manager" },
    });
    if (!done.ok) throw new Error("done");
    expect(getOpenEpisode(task.id)).toBeNull();
    expect(getTask(task.id)?.at_risk).toBe(false);
    expect(listTaskEpisodes(task.id)[0]).toMatchObject({ id: ep!.id, close_reason: "done" });
  });

  it("the Status pick goes with On track when leaving Blocked from the Status list", async () => {
    const { task } = setup();
    const blocked = await postStatusPulseAction({
      taskId: task.id,
      version: task.version,
      pulse: "blocked",
      summary: "No pump",
      target: LATER,
    });
    if (!blocked.ok) throw new Error("setup");
    expect(blocked.task.status).toBe("blocked");
    const back = await postStatusPulseAction({
      taskId: task.id,
      version: blocked.task.version,
      pulse: "on_track",
      summary: "Pump arrived",
      status: "in_progress",
    });
    expect(back.ok && back.task.status).toBe("in_progress");
  });

  it("refuses At risk on a finished task", async () => {
    const { task } = setup();
    const done = updateTask(task.id, { status: "done", progress: 100 });
    if (!done.ok) throw new Error("setup");
    const res = await postStatusPulseAction({
      taskId: task.id,
      version: done.task.version,
      pulse: "at_risk",
      summary: "Snag",
      target: LATER,
    });
    expect(res).toMatchObject({ ok: false, error: "invalid" });
  });

  it("On track clears a flag a late delivery set", async () => {
    const { task } = setup();
    updateTask(task.id, { at_risk: true });
    const flagged = getTask(task.id)!;
    const res = await postStatusPulseAction({
      taskId: task.id,
      version: flagged.version,
      pulse: "on_track",
      summary: "Delivered today",
    });
    expect(res.ok && res.task.at_risk).toBe(false);
  });

  it("returns a conflict when the flag must change and the panel is stale", async () => {
    const { task } = setup();
    const stale = task.version;
    updateTask(task.id, { title: "Pour slab (east)" });
    const res = await postStatusPulseAction({
      taskId: task.id,
      version: stale,
      pulse: "blocked",
      summary: "No pump",
      target: LATER,
    });
    expect(res).toMatchObject({ ok: false, error: "conflict" });
    expect(listStatusUpdates(task.id)).toEqual([]);
    expect(getOpenEpisode(task.id)).toBeNull();
    expect(getTask(task.id)?.at_risk).toBe(false);
  });

  it("accepts a stale version when the task row doesn't change (notes only append)", async () => {
    const { task } = setup();
    const stale = task.version;
    updateTask(task.id, { title: "Pour slab (east)" });
    const res = await postStatusPulseAction({ taskId: task.id, version: stale, pulse: "on_track", summary: "Fine" });
    expect(res.ok).toBe(true);
  });

  it("checks the note and the pulse (notes up to 1,000 characters)", async () => {
    const { task } = setup();
    for (const bad of [
      { pulse: "at_risk", summary: "   ", target: LATER },
      { pulse: "at_risk", summary: "x".repeat(1001), target: LATER },
      { pulse: "late", summary: "x" },
      { pulse: "at_risk", summary: "x", target: "31/03/2099" },
    ]) {
      const res = await postStatusPulseAction({ taskId: task.id, version: task.version, ...bad });
      expect(res, JSON.stringify(bad).slice(0, 40)).toMatchObject({ ok: false, error: "invalid" });
    }
    const ok = await postStatusPulseAction({ taskId: task.id, version: task.version, pulse: "on_track", summary: "x".repeat(1000) });
    expect(ok.ok).toBe(true);
  });

  it("needs edit rights on the task", async () => {
    const { task } = setup();
    deniedKeys.add("tasks.edit");
    const res = await postStatusPulseAction({
      taskId: task.id,
      version: task.version,
      pulse: "blocked",
      summary: "No pump",
      target: LATER,
    });
    expect(res).toMatchObject({ ok: false, error: "permission" });
    expect(listStatusUpdates(task.id)).toEqual([]);
    expect(getTask(task.id)?.at_risk).toBe(false);
  });
});

describe("activity feed", () => {
  it("returns comments, replies, pulses, date and status history for the task", async () => {
    const { task } = setup();
    const top = await comment(task.id, "Hello");
    await comment(task.id, "Reply", top.id);
    await postStatusPulseAction({ taskId: task.id, version: task.version, pulse: "at_risk", summary: "Rain", target: LATER });
    const a = await getTaskActivityAction(task.id);
    expect(a?.comments).toHaveLength(2);
    expect(a?.statusUpdates.map((u) => u.pulse)).toEqual(["at_risk"]);
    expect(a?.statusEvents.map((e) => e.to_status)).toEqual(["todo"]);
    expect(Array.isArray(a?.changes)).toBe(true);
    expect(await getTaskActivityAction(crypto.randomUUID())).toBeNull();
  });

  it("needs view rights", async () => {
    const { task } = setup();
    deniedKeys.add("tasks.view");
    await expect(getTaskActivityAction(task.id)).rejects.toThrow(/tasks.view/);
  });
});

describe("successor links through the dependency action", () => {
  it("adds a successor on the other task and previews the shift from this one", async () => {
    const { project, task } = setup(); // 1–5 Dec
    const next = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Strip forms",
      start_date: "2026-12-02",
      end_date: "2026-12-03",
    });
    const res = await setTaskDependenciesAction({
      taskId: next.id,
      version: next.version,
      dependencies: [{ depends_on_task_id: task.id, type: "FS", lag_days: 1 }],
      shiftsFrom: task.id,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.task.dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: task.id, type: "FS", lag_days: 1 }),
    ]);
    expect(res.shiftsFrom?.taskId).toBe(task.id);
    expect(res.shiftsFrom?.shifts).toEqual([
      expect.objectContaining({
        id: next.id,
        to: { start: "2026-12-07", end: "2026-12-08" },
      }),
    ]);
    expect(audit.at(-1)).toMatchObject({ action: "dependencies_changed", entity_id: next.id });
  });

  it("uses the successor's version and edit rights", async () => {
    const { project, task } = setup();
    const next = createTask({ org_id: "org-1", project_id: project.id, title: "Strip forms" });
    const v = next.version;
    updateTask(next.id, { title: "Strip forms (east)" });
    const stale = await setTaskDependenciesAction({
      taskId: next.id,
      version: v,
      dependencies: [{ depends_on_task_id: task.id, type: "FS", lag_days: 0 }],
      shiftsFrom: task.id,
    });
    expect(stale).toMatchObject({ ok: false, error: "conflict" });
    deniedKeys.add("tasks.edit");
    await expect(
      setTaskDependenciesAction({
        taskId: next.id,
        version: getTask(next.id)!.version,
        dependencies: [{ depends_on_task_id: task.id, type: "FS", lag_days: 0 }],
      })
    ).rejects.toThrow(/tasks.edit/);
  });
});
