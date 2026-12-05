import { beforeEach, describe, expect, it, vi } from "vitest";

const { audit, events, emails, deniedKeys } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  emails: [] as Record<string, unknown>[],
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
vi.mock("@/lib/events/emit", () => ({
  emitEvent: async (row: Record<string, unknown>) => {
    events.push(row);
  },
}));
vi.mock("@/lib/email/send", () => ({
  queueEmail: async (row: Record<string, unknown>) => {
    emails.push(row);
    return row;
  },
}));

import type { SessionPayload } from "@/lib/auth/session";
import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  createInputRequest,
  moveRequest,
} from "@/modules/input-requests/service";
import { getInputRequest, listTaskInputRequests } from "@/modules/input-requests/store";
import { listNotifications } from "@/modules/notifications/store";
import { addProjectMember, createProjectFromWizard } from "@/modules/projects/store";
import { createTask, getTask, listStatusUpdates, updateTask } from "@/modules/tasks/store";

const KEVIN = "00000000-0000-4000-8000-000000000102"; // Project Manager
const SARA = "00000000-0000-4000-8000-000000000103"; // Site Staff
const VINCE = "00000000-0000-4000-8000-000000000104"; // Viewer
const ANYA = "00000000-0000-4000-8000-000000000101"; // Admin (no seat needed)
const TODAY = "2026-12-05";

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
  const project = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: `Needs input ${crypto.randomUUID().slice(0, 6)}`,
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

function ask(taskId: string, p: Partial<Parameters<typeof createInputRequest>[1]> = {}, who = kevin) {
  const task = getTask(taskId)!;
  return createInputRequest(
    who,
    {
      taskId,
      version: task.version,
      toUserId: SARA,
      question: "Which concrete mix for the slab?",
      deadline: "2026-12-08",
      blocking: false,
      ...p,
    },
    TODAY
  );
}

beforeEach(() => {
  audit.length = 0;
  events.length = 0;
  emails.length = 0;
  deniedKeys.clear();
});

describe("raising a request", () => {
  it("stores the request, tells the person asked live, and audits it", async () => {
    const { task } = setup();
    const res = await ask(task.id);
    if (!res.ok) throw new Error(res.message);
    expect(res.request).toMatchObject({
      task_id: task.id,
      project_id: task.project_id,
      from_user_id: KEVIN,
      from_name: "Kevin Ramdial",
      to_user_id: SARA,
      to_name: "Sara Site",
      question: "Which concrete mix for the slab?",
      deadline: "2026-12-08",
      blocking: false,
      status: "open",
      answer: null,
      pulse_id: null,
    });
    expect(res.pulse).toBeNull();
    const notice = listNotifications(SARA, 5).find((n) => n.id === res.request.notification_id);
    expect(notice).toMatchObject({
      event_key: "input_request.created",
      title: "Kevin Ramdial needs your input on “Pour slab”",
      body: "Which concrete mix for the slab?",
      href: `/projects/${task.project_id}/tasks?task=${task.id}&highlight=request-${res.request.id}`,
      read_at: null,
    });
    expect(audit.find((a) => a.entity_type === "input_request")).toMatchObject({
      action: "create",
      entity_id: res.request.id,
      after_data: expect.objectContaining({ to_user_id: SARA, blocking: false }),
    });
    expect(events.find((e) => e.event_key === "input_request.created")).toBeTruthy();
  });

  it("a blocker posts a Blocked pulse and flags the task at risk", async () => {
    const { task } = setup();
    const res = await ask(task.id, { blocking: true });
    if (!res.ok) throw new Error(res.message);
    expect(res.pulse).toMatchObject({ pulse: "blocked", summary: "Waiting on Sara Site: Which concrete mix for the slab?" });
    expect(res.request.pulse_id).toBe(res.pulse!.id);
    expect(getTask(task.id)?.at_risk).toBe(true);
    expect(listStatusUpdates(task.id)[0]?.id).toBe(res.pulse!.id);
    expect(audit.find((a) => a.action === "status_pulse")).toMatchObject({
      entity_id: task.id,
      after_data: { at_risk: true, pulse: "blocked" },
    });
    expect(listNotifications(SARA, 5)[0]?.title).toBe(
      "Kevin Ramdial is blocked on “Pour slab” until you answer"
    );
  });

  it("a blocker from someone who cannot edit the task is raised without a pulse", async () => {
    const { task } = setup();
    deniedKeys.add("tasks.edit");
    const res = await ask(task.id, { blocking: true });
    if (!res.ok) throw new Error(res.message);
    expect(res.pulse).toBeNull();
    expect(res.pulseNote).toMatch(/can view this task but not change it/);
    expect(res.request.blocking).toBe(true);
    expect(getTask(task.id)?.at_risk ?? false).toBe(false);
  });

  it("a stale drawer gets the conflict and nothing is stored", async () => {
    const { task } = setup();
    const seen = task.version;
    updateTask(task.id, { title: "Pour slab (moved)" });
    const res = await createInputRequest(
      kevin,
      { taskId: task.id, version: seen, toUserId: SARA, question: "Q?", deadline: "2026-12-08", blocking: true },
      TODAY
    );
    expect(res).toMatchObject({ ok: false, error: "conflict" });
    expect(listTaskInputRequests(task.id)).toEqual([]);
  });

  it("checks the question, deadline and person", async () => {
    const { task } = setup();
    expect(await ask(task.id, { question: "  " })).toMatchObject({ ok: false, error: "invalid" });
    expect(await ask(task.id, { question: "x".repeat(501) })).toMatchObject({ ok: false, message: /500 characters/ });
    expect(await ask(task.id, { deadline: "2026-12-04" })).toMatchObject({ ok: false, message: /past/ });
    expect(await ask(task.id, { deadline: "soon" })).toMatchObject({ ok: false, message: "Pick a deadline." });
    expect(await ask(task.id, { toUserId: KEVIN })).toMatchObject({ ok: false, message: /another project member/ });
    expect(await ask(task.id, { toUserId: "not-a-user" })).toMatchObject({ ok: false, message: /not on this project/ });
    // Org Admins are on every project's @ list, so they can be asked.
    expect(await ask(task.id, { toUserId: ANYA })).toMatchObject({ ok: true });
  });

  it("viewers cannot raise requests; people outside the project cannot see the task", async () => {
    const { task } = setup();
    expect(await ask(task.id, {}, vince)).toMatchObject({ ok: false, error: "permission" });
    deniedKeys.add("tasks.view");
    expect(await ask(task.id)).toMatchObject({ ok: false, error: "permission" });
  });
});

describe("answer, acknowledge, cancel", () => {
  it("the person asked answers; the asker is told and their notice is cleared", async () => {
    const { task } = setup();
    const created = await ask(task.id, { blocking: true });
    if (!created.ok) throw new Error(created.message);
    audit.length = 0;
    const res = await moveRequest(sara, created.request.id, "answer", "  32 MPa, as agreed  ");
    if (!res.ok) throw new Error(res.message);
    expect(res.request).toMatchObject({ status: "answered", answer: "32 MPa, as agreed" });
    expect(res.request.answered_at).toBeTruthy();
    // Sara has dealt with it: her notice is read.
    expect(listNotifications(SARA, 5).find((n) => n.id === created.request.notification_id)?.read_at).toBeTruthy();
    expect(listNotifications(KEVIN, 5)[0]).toMatchObject({
      event_key: "input_request.answered",
      title: "Sara Site answered your question on “Pour slab”",
      body: "32 MPa, as agreed — post an On track pulse when the task can move again.",
    });
    expect(audit).toEqual([
      expect.objectContaining({
        action: "answered",
        entity_type: "input_request",
        before_data: { status: "open" },
        after_data: expect.objectContaining({ status: "answered", answer: "32 MPa, as agreed" }),
      }),
    ]);
    // Answering does not claim On track for anyone.
    expect(getTask(task.id)?.at_risk).toBe(true);
  });

  it("only the person asked answers or acknowledges, and only once", async () => {
    const { task } = setup();
    const created = await ask(task.id);
    if (!created.ok) throw new Error(created.message);
    expect(await moveRequest(kevin, created.request.id, "answer", "me?")).toMatchObject({ ok: false, error: "permission" });
    expect(await moveRequest(vince, created.request.id, "acknowledge")).toMatchObject({ ok: false, error: "permission" });
    expect(await moveRequest(sara, created.request.id, "answer", "   ")).toMatchObject({ ok: false, error: "invalid" });
    expect(await moveRequest(sara, created.request.id, "acknowledge")).toMatchObject({ ok: true });
    expect(getInputRequest(created.request.id)?.status).toBe("acknowledged");
    expect(listNotifications(KEVIN, 5)[0]?.event_key).toBe("input_request.acknowledged");
    expect(await moveRequest(sara, created.request.id, "answer", "late")).toMatchObject({ ok: false, error: "closed" });
  });

  it("the asker cancels, the person asked is told; others need tasks.manage", async () => {
    const { task } = setup();
    const a = await ask(task.id);
    const b = await ask(task.id, { question: "Second?" });
    if (!a.ok || !b.ok) throw new Error("setup");
    deniedKeys.add("tasks.manage");
    expect(await moveRequest(sara, a.request.id, "cancel")).toMatchObject({ ok: false, error: "permission" });
    expect(await moveRequest(kevin, a.request.id, "cancel")).toMatchObject({ ok: true });
    expect(getInputRequest(a.request.id)).toMatchObject({ status: "cancelled", cancelled_by_name: "Kevin Ramdial" });
    expect(listNotifications(SARA, 5)[0]).toMatchObject({ event_key: "input_request.cancelled" });
    deniedKeys.delete("tasks.manage");
    // Sara is not the asker, but with tasks.manage she may clear it.
    expect(await moveRequest(sara, b.request.id, "cancel")).toMatchObject({ ok: true });
  });
});
