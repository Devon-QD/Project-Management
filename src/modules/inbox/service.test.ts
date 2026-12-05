import { beforeEach, describe, expect, it, vi } from "vitest";

const { audit, deniedKeys } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  deniedKeys: new Set<string>(),
}));

vi.mock("@/lib/permissions/check", () => {
  class PermissionDeniedError extends Error {
    readonly code = "PERMISSION_DENIED" as const;
  }
  return {
    PermissionDeniedError,
    hasPermission: (_s: unknown, key: string) => !deniedKeys.has(key),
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
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => {} }));
vi.mock("@/lib/email/send", () => ({ queueEmail: async (row: unknown) => row }));
// processMentions is server-only; replies in these tests mention nobody.
vi.mock("@/modules/mentions/service", () => ({ processMentions: async () => [] }));

import type { SessionPayload } from "@/lib/auth/session";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { listCostCodes } from "@/modules/budget/store";
import { ackStampsFor } from "@/modules/inbox/ack-store";
import { loadNeedsInput } from "@/modules/inbox/needs-input-server";
import { acknowledgeItem, quickReply } from "@/modules/inbox/service";
import { tzDateIso } from "@/lib/schedule/progress";
import { createInputRequest } from "@/modules/input-requests/service";
import { getInputRequest } from "@/modules/input-requests/store";
import { addMention, getMention } from "@/modules/mentions/store";
import { listNotifications } from "@/modules/notifications/store";
import { convertPRToPO, createPR, submitPOForApproval } from "@/modules/procurement/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import { addProjectMember, createProjectFromWizard } from "@/modules/projects/store";
import { addComment, createTask, getTask, listComments, updateTask } from "@/modules/tasks/store";

const KEVIN = "00000000-0000-4000-8000-000000000102"; // Project Manager
const SARA = "00000000-0000-4000-8000-000000000103"; // Site Staff
const VINCE = "00000000-0000-4000-8000-000000000104"; // Viewer
const TODAY = "2026-12-05";
const HOUR = 3_600_000;

function sessionFor(sub: string, full_name: string, role_name: string): SessionPayload {
  return {
    sub,
    email: `${sub}@example.com`,
    full_name,
    org_id: DEMO_ORG_ID,
    role_id: "",
    role_name,
    status: "active",
    mfa_required: false,
    mfa_ok: true,
    sid: "s",
    iat: 0,
    exp: 0,
  };
}
const kevin = sessionFor(KEVIN, "Kevin Ramdial", "Project Manager");
const sara = sessionFor(SARA, "Sara Site", "Site Staff");
const vince = sessionFor(VINCE, "Vince Viewer", "Viewer");

function setup() {
  ensureDemoSeed();
  const project = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: `Inbox ${crypto.randomUUID().slice(0, 6)}`,
    creator: { id: KEVIN, name: "Kevin Ramdial" },
  }).project;
  addProjectMember({ project_id: project.id, user_id: SARA, user_name: "Sara Site", project_role: "member" });
  addProjectMember({ project_id: project.id, user_id: VINCE, user_name: "Vince Viewer", project_role: "viewer" });
  const task = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Pour slab",
    start_date: "2026-12-07",
    end_date: "2026-12-11",
  });
  return { project, task };
}

/** Sara @mentions `who` in a comment on the task. */
function mentionIn(taskId: string, projectId: string, who: string) {
  const comment = addComment({
    task_id: taskId,
    author_id: SARA,
    author_name: "Sara Site",
    body: `Can you check this @[Someone](${who})?`,
  });
  const mention = addMention({
    org_id: DEMO_ORG_ID,
    source_type: "task_comment",
    source_id: comment.id,
    source_label: "Pour slab",
    parent_type: "task",
    parent_id: taskId,
    project_id: projectId,
    mentioned_user_id: who,
    author_id: SARA,
    snippet: comment.body,
    href: `/projects/${projectId}/tasks?task=${taskId}`,
  });
  return { comment, mention };
}

/** A PO on the project waiting on a Project Manager. */
function pendingApproval(projectId: string) {
  const pr = createPR({
    org_id: DEMO_ORG_ID,
    project_id: projectId,
    title: "Rebar",
    requested_by: KEVIN,
    items: [
      { id: "", description: "Rebar", qty: 1, unit: "t", cost_code_id: listCostCodes()[0]!.id, est_unit_price_base: 100 },
    ],
  });
  const po = convertPRToPO({ pr_id: pr.id, supplier_id: listSuppliers()[0]!.id, currency: "TTD", fx_rate: 1 });
  const res = submitPOForApproval(po.id)!;
  expect(res.approval.assignee_role).toBe("Project Manager");
  return res.approval;
}

async function askKevin(taskId: string, p: { blocking?: boolean; deadline?: string } = {}) {
  const res = await createInputRequest(
    sara,
    {
      taskId,
      version: getTask(taskId)!.version,
      toUserId: KEVIN,
      question: "OK to pour Monday?",
      deadline: p.deadline ?? "2026-12-08",
      blocking: p.blocking ?? false,
    },
    TODAY
  );
  if (!res.ok) throw new Error(res.message);
  return res.request;
}

beforeEach(() => {
  audit.length = 0;
  deniedKeys.clear();
});

describe("Needs my input", () => {
  it("gathers mentions, requests, approvals and ball-in-court tasks on my projects", async () => {
    const { project, task } = setup();
    const ball = createTask({ org_id: DEMO_ORG_ID, project_id: project.id, title: "Strip forms", end_date: "2026-12-20" });
    updateTask(ball.id, { ball_in_court_id: KEVIN, assignee_id: SARA, assignee_name: "Sara Site" });
    const { mention } = mentionIn(task.id, project.id, KEVIN);
    const request = await askKevin(task.id, { blocking: true, deadline: "2026-12-06" });
    const approval = pendingApproval(project.id);

    const nowMs = Date.parse(approval.due_at) - 10 * HOUR;
    const mine = loadNeedsInput(kevin, { todayIso: TODAY, nowMs }).items.filter((i) => i.projectId === project.id);
    expect(mine.map((i) => [i.kind, i.id])).toEqual(
      expect.arrayContaining([
        ["mention", mention.id],
        ["request", request.id],
        ["approval", approval.id],
        ["ball", ball.id],
      ])
    );
    expect(mine).toHaveLength(4);
    const req = mine.find((i) => i.kind === "request")!;
    expect(req).toMatchObject({ blocking: true, title: "Sara Site is blocked until you answer", taskTitle: "Pour slab" });
    expect(mine.find((i) => i.kind === "mention")).toMatchObject({ canReply: true, replyLabel: "Reply" });
    expect(mine.find((i) => i.kind === "approval")).toMatchObject({ canReply: false, canAcknowledge: true });

    // Sara sees none of Kevin's items; the viewer cannot reply to a mention.
    expect(loadNeedsInput(sara, { todayIso: TODAY, nowMs }).items.filter((i) => i.projectId === project.id)).toEqual([]);
    const v = mentionIn(task.id, project.id, VINCE).mention;
    const vItem = loadNeedsInput(vince, { todayIso: TODAY, nowMs }).items.find((i) => i.id === v.id);
    expect(vItem).toMatchObject({ kind: "mention", canReply: false });
  });

  it("orders overdue first and drops what was dealt with", async () => {
    const { project, task } = setup();
    const later = await askKevin(task.id, { deadline: "2026-12-20" });
    const soon = await askKevin(task.id, { deadline: "2026-12-06" });
    // Due yesterday: created as of an earlier day, then the day moves on.
    const overdue = await createInputRequest(
      sara,
      { taskId: task.id, version: getTask(task.id)!.version, toUserId: KEVIN, question: "Late?", deadline: "2026-12-05", blocking: false },
      "2026-12-04"
    );
    if (!overdue.ok) throw new Error(overdue.message);
    const ids = () =>
      loadNeedsInput(kevin, { todayIso: "2026-12-06" }).items.filter((i) => i.projectId === project.id).map((i) => i.id);
    expect(ids()).toEqual([overdue.request.id, soon.id, later.id]);

    await acknowledgeItem(kevin, { kind: "request", id: soon.id });
    expect(ids()).toEqual([overdue.request.id, later.id]);
  });

  it("hides a project's items from someone who can no longer open it", async () => {
    const { project, task } = setup();
    await askKevin(task.id);
    const outsider = sessionFor("00000000-0000-4000-8000-000000000999", "Nobody", "Site Staff");
    expect(loadNeedsInput(outsider, { todayIso: TODAY }).items.filter((i) => i.projectId === project.id)).toEqual([]);
  });
});

describe("Quick reply", () => {
  it("on a request answers it and tells the asker", async () => {
    const { task } = setup();
    const request = await askKevin(task.id);
    const res = await quickReply(kevin, { kind: "request", id: request.id, body: "Yes, Monday 7am." });
    expect(res).toMatchObject({ ok: true, kind: "request" });
    expect(getInputRequest(request.id)).toMatchObject({ status: "answered", answer: "Yes, Monday 7am." });
    expect(listNotifications(SARA, 5)[0]).toMatchObject({ event_key: "input_request.answered" });
  });

  it("on a mention replies in the thread, marks it read and tells the author", async () => {
    const { project, task } = setup();
    const { comment, mention } = mentionIn(task.id, project.id, KEVIN);
    const res = await quickReply(kevin, { kind: "mention", id: mention.id, body: "Checked, all good." });
    if (!res.ok) throw new Error(res.message);
    expect(res.comment).toMatchObject({ task_id: task.id, parent_id: comment.id, author_id: KEVIN, body: "Checked, all good." });
    expect(listComments(task.id).some((c) => c.id === res.comment!.id)).toBe(true);
    expect(getMention(mention.id)?.read_at).toBeTruthy();
    expect(listNotifications(SARA, 5)[0]).toMatchObject({
      event_key: "mention.replied",
      title: "Kevin Ramdial replied to you on “Pour slab”",
      entity_type: "task_comment",
      entity_id: res.comment!.id,
    });
    expect(audit.map((a) => [a.entity_type, a.action])).toEqual(
      expect.arrayContaining([
        ["task_comment", "reply"],
        ["mention", "replied"],
      ])
    );
  });

  it("a viewer cannot reply to a mention, and nothing is marked read", async () => {
    const { project, task } = setup();
    const { mention } = mentionIn(task.id, project.id, VINCE);
    const res = await quickReply(vince, { kind: "mention", id: mention.id, body: "Me too" });
    expect(res).toMatchObject({ ok: false, error: "permission" });
    expect(getMention(mention.id)?.read_at).toBeNull();
  });

  it("on a ball-in-court task comments, tells the assignee, and sets it aside", async () => {
    const { project, task } = setup();
    updateTask(task.id, { ball_in_court_id: KEVIN, assignee_id: SARA, assignee_name: "Sara Site" });
    const res = await quickReply(kevin, { kind: "ball", id: task.id, body: "Approved the method statement." });
    if (!res.ok) throw new Error(res.message);
    expect(res.comment).toMatchObject({ parent_id: null, task_id: task.id });
    expect(listNotifications(SARA, 5)[0]).toMatchObject({ event_key: "ball_in_court.replied" });
    expect(loadNeedsInput(kevin, { todayIso: TODAY }).items.some((i) => i.projectId === project.id)).toBe(false);
  });

  it("refuses empty replies, approvals and other people's items", async () => {
    const { project, task } = setup();
    const request = await askKevin(task.id);
    expect(await quickReply(kevin, { kind: "request", id: request.id, body: "  " })).toMatchObject({ ok: false, error: "invalid" });
    expect(await quickReply(kevin, { kind: "approval", id: "a1", body: "ok" })).toMatchObject({ ok: false, message: /Approvals page/ });
    expect(await quickReply(sara, { kind: "request", id: request.id, body: "me" })).toMatchObject({ ok: false, error: "permission" });
    const { mention } = mentionIn(task.id, project.id, KEVIN);
    expect(await quickReply(vince, { kind: "mention", id: mention.id, body: "x" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await quickReply(sara, { kind: "ball", id: task.id, body: "x" })).toMatchObject({ ok: false, error: "closed" });
  });
});

describe("Acknowledge", () => {
  it("a mention is read without a reply, audited once", async () => {
    const { project, task } = setup();
    const { mention } = mentionIn(task.id, project.id, KEVIN);
    expect(await acknowledgeItem(kevin, { kind: "mention", id: mention.id })).toMatchObject({ ok: true });
    expect(getMention(mention.id)?.read_at).toBeTruthy();
    expect(await acknowledgeItem(kevin, { kind: "mention", id: mention.id })).toMatchObject({ ok: true });
    expect(audit.filter((a) => a.entity_type === "mention")).toHaveLength(1);
    expect(listComments(task.id)).toHaveLength(1);
  });

  it("an approval is set aside until it falls overdue", async () => {
    const { project } = setup();
    const approval = pendingApproval(project.id);
    const due = Date.parse(approval.due_at);
    const has = (nowMs: number) =>
      loadNeedsInput(kevin, { todayIso: TODAY, nowMs }).items.some((i) => i.id === approval.id);
    expect(await acknowledgeItem(kevin, { kind: "approval", id: approval.id }, due - 10 * HOUR)).toMatchObject({ ok: true });
    expect(ackStampsFor(KEVIN).has(`approval:${approval.id}`)).toBe(true);
    expect(has(due - 5 * HOUR)).toBe(false);
    expect(has(due + HOUR)).toBe(true);
    expect(audit.find((a) => a.entity_type === "inbox_ack")).toMatchObject({
      action: "acknowledged",
      after_data: expect.objectContaining({ item_type: "approval", item_id: approval.id, via: "acknowledge" }),
    });
    // Over the approver's limit: not theirs to acknowledge.
    deniedKeys.add("procurement.approve");
    expect(await acknowledgeItem(kevin, { kind: "approval", id: approval.id }, due + HOUR)).toMatchObject({ ok: false, error: "closed" });
  });

  it("a ball-in-court task comes back when the task changes", async () => {
    const { project, task } = setup();
    updateTask(task.id, { ball_in_court_id: KEVIN });
    const has = () => loadNeedsInput(kevin, { todayIso: TODAY }).items.some((i) => i.projectId === project.id);
    expect(await acknowledgeItem(kevin, { kind: "ball", id: task.id })).toMatchObject({ ok: true });
    expect(has()).toBe(false);
    updateTask(task.id, { description: "New drawing issued" });
    expect(has()).toBe(true);
  });
});

describe("Deadlines in Needs my input (1.19.1)", () => {
  // TODAY (2026-12-05) is a Saturday.
  function myTask(projectId: string, title: string, patch: Record<string, unknown>) {
    const t = createTask({ org_id: DEMO_ORG_ID, project_id: projectId, title, start_date: "2026-12-01", end_date: "2026-12-09" });
    updateTask(t.id, { assignee_id: KEVIN, assignee_name: "Kevin Ramdial", ...patch });
    return t;
  }
  const deadlines = (s: SessionPayload, projectId: string, todayIso = TODAY) =>
    loadNeedsInput(s, { todayIso }).items.filter((i) => i.projectId === projectId && i.kind === "deadline");

  it("lists my open tasks whose deadline is near or passed, and nothing else", () => {
    const { project } = setup();
    const near = myTask(project.id, "Strip forms", { deadline: "2026-12-09", end_date: "2026-12-10" });
    // Planned to finish before its deadline, but the deadline has passed.
    const passed = myTask(project.id, "Survey", { deadline: "2026-12-02", end_date: "2026-12-01" });
    myTask(project.id, "Far off", { deadline: "2026-12-30" });
    myTask(project.id, "No deadline", {});
    myTask(project.id, "Finished", { deadline: "2026-12-09", status: "done", progress: 100 });
    const saras = myTask(project.id, "Sara's", { deadline: "2026-12-09", assignee_id: SARA, assignee_name: "Sara Site" });

    const items = deadlines(kevin, project.id);
    expect(items.map((i) => i.id)).toEqual([passed.id, near.id]);
    expect(items[0]).toMatchObject({ due: "overdue", title: "Deadline passed: “Survey”", canReply: true });
    expect(items[0]!.dueLabel).toMatch(/^Deadline passed \d+ working days? ago$/);
    expect(items[1]).toMatchObject({
      due: "due_soon",
      dueLabel: "Deadline in 3 working days",
      body: "Finishes 1 working day after its deadline",
      href: `/projects/${project.id}/tasks?task=${near.id}`,
    });
    // "Finishes before its deadline" would contradict "passed": left out.
    expect(items[0]!.body).toBe("Deadline 2026-12-02");
    expect(deadlines(sara, project.id).map((i) => i.id)).toEqual([saras.id]);
    // Someone who cannot open the project sees none of it.
    const outsider = sessionFor("00000000-0000-4000-8000-000000000999", "Nobody", "Site Staff");
    expect(deadlines(outsider, project.id)).toEqual([]);
  });

  it("acknowledge sets a deadline aside until it passes or the finish moves", async () => {
    const { project } = setup();
    const t = myTask(project.id, "Strip forms", { deadline: "2026-12-09" });
    const nowMs = Date.parse("2026-12-05T12:00:00-04:00");
    expect(await acknowledgeItem(kevin, { kind: "deadline", id: t.id }, nowMs)).toMatchObject({ ok: true, kind: "deadline" });
    expect(ackStampsFor(KEVIN).has(`task_deadline:${t.id}`)).toBe(true);
    expect(deadlines(kevin, project.id)).toEqual([]);
    expect(audit.find((a) => a.entity_type === "inbox_ack" && a.entity_label === "Strip forms")).toMatchObject({
      action: "acknowledged",
      after_data: expect.objectContaining({ item_type: "task_deadline", item_id: t.id, via: "acknowledge" }),
    });
    // The deadline passes: it is back.
    expect(deadlines(kevin, project.id, "2026-12-10").map((i) => i.id)).toEqual([t.id]);
    // The finish moves: back today too.
    updateTask(t.id, { end_date: "2026-12-11" });
    expect(deadlines(kevin, project.id).map((i) => i.id)).toEqual([t.id]);
    // Not Sara's to acknowledge.
    expect(await acknowledgeItem(sara, { kind: "deadline", id: t.id }, nowMs)).toMatchObject({ ok: false, error: "closed" });
  });

  it("quick reply comments on the task and sets the deadline aside", async () => {
    const { project } = setup();
    const today = tzDateIso();
    const t = myTask(project.id, "Pour slab", { deadline: today, end_date: today });
    const res = await quickReply(kevin, { kind: "deadline", id: t.id, body: "Pour confirmed for this morning." });
    expect(res).toMatchObject({ ok: true, kind: "deadline", id: t.id });
    expect(listComments(t.id).map((c) => c.body)).toContain("Pour confirmed for this morning.");
    expect(deadlines(kevin, project.id, today)).toEqual([]);
    expect(await quickReply(sara, { kind: "deadline", id: t.id, body: "x" })).toMatchObject({ ok: false, error: "closed" });
  });
});
