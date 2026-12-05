/**
 * Task conversations in real time (1.20.0): what is pushed when a comment,
 * reply, pulse, mention, input request or answer is saved, who receives it,
 * and how it crosses workers in one NOTIFY.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { audit, events, emails } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  emails: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/permissions/check", () => {
  class PermissionDeniedError extends Error {
    readonly code = "PERMISSION_DENIED" as const;
  }
  return {
    PermissionDeniedError,
    hasPermission: () => true,
    requirePermission: async () => {},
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
import { subscribeLiveSse } from "@/lib/live/hub";
import {
  mergeTalkPushes,
  packTalkPayloads,
  parseTalkPayload,
  queueTalk,
  queuedTalk,
  TALK_PAYLOAD_MAX,
} from "@/lib/live/talk";
import {
  parseTalkMessage,
  parseTalkPush,
  talkTouchesActivity,
  type TalkPush,
} from "@/lib/live/talk-types";
import { talkChunk, talkForViewer } from "@/lib/live/talk-visibility";
import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  createInputRequest,
  moveRequest,
} from "@/modules/input-requests/service";
import { markAllRead, pushNotification } from "@/modules/notifications/store";
import { addProjectMember, createProjectFromWizard } from "@/modules/projects/store";
import { postTaskComment } from "@/modules/tasks/comment-server";
import { createTask, getTask } from "@/modules/tasks/store";

const KEVIN = "00000000-0000-4000-8000-000000000102"; // Project Manager
const SARA = "00000000-0000-4000-8000-000000000103"; // Site Staff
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

function push(p: Partial<TalkPush> = {}): TalkPush {
  return {
    kind: "comment",
    scope: "task",
    orgId: "org-1",
    projectId: "p1",
    taskId: "t1",
    entityId: "c1",
    actorId: "u1",
    userIds: [],
    ...p,
  };
}

/** Pushes this worker hands its open streams. */
let seen: TalkPush[] = [];
let unsubscribe: () => void = () => {};
beforeEach(() => {
  seen = [];
  audit.length = 0;
  events.length = 0;
  emails.length = 0;
  unsubscribe = subscribeLiveSse({
    enqueue: () => {},
    close: () => {},
    talk: (p) => {
      seen.push(p);
      return null;
    },
  });
});
afterEach(() => unsubscribe());

function setup() {
  const project = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: `Talk ${crypto.randomUUID().slice(0, 6)}`,
    creator: { id: KEVIN, name: "Kevin Ramdial" },
  }).project;
  addProjectMember({
    project_id: project.id,
    user_id: SARA,
    user_name: "Sara Site",
    project_role: "member",
  });
  const task = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Pour slab",
    start_date: "2026-12-07",
    end_date: "2026-12-11",
  });
  return { project, task };
}

describe("talk payloads", () => {
  it("parses pushes and browser messages and rejects junk", () => {
    expect(parseTalkPush(push())).toMatchObject({ kind: "comment", scope: "task", taskId: "t1" });
    expect(parseTalkPush({ ...push(), kind: "nope" })).toBeNull();
    expect(parseTalkPush({ ...push(), scope: "everyone" })).toBeNull();
    // A personal push names who it is for.
    expect(parseTalkPush(push({ scope: "personal", userIds: [] }))).toBeNull();
    expect(parseTalkPush(null)).toBeNull();
    expect(
      parseTalkMessage({ kind: "answer", projectId: "p1", taskId: "t1", actorId: "u", forMe: true })
    ).toEqual({ kind: "answer", projectId: "p1", taskId: "t1", actorId: "u", forMe: true });
    expect(parseTalkMessage({ kind: "answer", forMe: "yes" })?.forMe).toBe(false);
    expect(parseTalkMessage({ kind: 4 })).toBeNull();
  });

  it("knows which kinds change a task's Activity list", () => {
    for (const kind of ["comment", "reply", "pulse", "request", "answer"] as const) {
      expect(talkTouchesActivity({ kind })).toBe(true);
    }
    expect(talkTouchesActivity({ kind: "inbox" })).toBe(false);
  });

  it("merges one save into one push per task change and one personal push per org", () => {
    const merged = mergeTalkPushes([
      push({ kind: "comment", entityId: "c1", userIds: ["b"] }),
      push({ kind: "comment", entityId: "c1", userIds: ["c"] }),
      push({ kind: "inbox", scope: "personal", projectId: "p1", taskId: "t1", userIds: ["b"] }),
      push({ kind: "inbox", scope: "personal", userIds: ["c", "b"] }),
      push({ kind: "request", entityId: "r1", userIds: ["a", "b"] }),
    ]);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toMatchObject({ kind: "comment", userIds: ["b", "c"] });
    // Personal pushes carry no project or task: only "something for you".
    expect(merged[1]).toMatchObject({
      kind: "inbox",
      scope: "personal",
      projectId: null,
      taskId: null,
      userIds: ["b", "c"],
    });
    expect(merged[2]).toMatchObject({ kind: "request", userIds: ["a", "b"] });
  });

  it("keeps every NOTIFY under the payload limit without losing anyone", () => {
    const many = Array.from({ length: 600 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const pushes = [
      push({ kind: "inbox", scope: "personal", userIds: many }),
      push({ kind: "comment" }),
      push({ kind: "reply", entityId: "c2" }),
    ];
    const payloads = packTalkPayloads("w1", pushes);
    expect(payloads.length).toBeGreaterThan(1);
    const got: TalkPush[] = [];
    for (const p of payloads) {
      expect(Buffer.byteLength(p)).toBeLessThanOrEqual(TALK_PAYLOAD_MAX);
      got.push(...parseTalkPayload(JSON.parse(p), "another-worker"));
    }
    const people = got.filter((p) => p.scope === "personal").flatMap((p) => p.userIds);
    expect(new Set(people)).toEqual(new Set(many));
    expect(got.filter((p) => p.scope === "task").map((p) => p.kind)).toEqual(["comment", "reply"]);
    // Small saves are one NOTIFY.
    expect(packTalkPayloads("w1", [push(), push({ kind: "reply" })])).toHaveLength(1);
  });

  it("skips this worker's own NOTIFY echo (it already told its streams)", () => {
    const payload = JSON.parse(packTalkPayloads("me", [push()])[0]!);
    expect(parseTalkPayload(payload, "me")).toEqual([]);
    expect(parseTalkPayload(payload, "other")).toHaveLength(1);
    expect(parseTalkPayload({ o: "x", p: "junk" }, "me")).toEqual([]);
    expect(parseTalkPayload(null, "me")).toEqual([]);
  });
});

describe("who receives a push", () => {
  const viewer = { sub: "b", org_id: "org-1", role_id: "", role_name: "Member" };
  const canView = (_v: unknown, projectId: string) => projectId === "p1";

  it("task pushes go to everyone who can open the project, flagged when for them", () => {
    expect(talkForViewer(viewer, push(), canView)).toEqual({
      kind: "comment",
      projectId: "p1",
      taskId: "t1",
      actorId: "u1",
      forMe: false,
    });
    expect(talkForViewer(viewer, push({ userIds: ["a", "b"] }), canView)?.forMe).toBe(true);
    expect(talkForViewer(viewer, push({ projectId: "p2" }), canView)).toBeNull();
    expect(talkForViewer(viewer, push({ orgId: "org-2" }), canView)).toBeNull();
  });

  it("personal pushes go only to the people named, with nothing about others", () => {
    const p = push({ kind: "inbox", scope: "personal", userIds: ["a", "b"] });
    const msg = talkForViewer(viewer, p, canView);
    expect(msg).toEqual({ kind: "inbox", projectId: null, taskId: null, actorId: "u1", forMe: true });
    expect(JSON.stringify(msg)).not.toContain('"a"');
    expect(talkForViewer({ ...viewer, sub: "c" }, p, canView)).toBeNull();
  });

  it("formats an SSE talk event", () => {
    const chunk = talkChunk(
      { sub: "b", org_id: "org-1", role_id: "", role_name: "Admin" },
      push({ kind: "inbox", scope: "personal", userIds: ["b"] })
    );
    expect(chunk).toMatch(/^event: talk\ndata: \{.*"forMe":true.*\}\n\n$/);
  });
});

describe("saves announce themselves", () => {
  it("without SQL persistence, queued pushes reach this worker's streams at once", () => {
    queueTalk(push({ kind: "pulse" }));
    expect(seen.map((p) => p.kind)).toEqual(["pulse"]);
    expect(queuedTalk()).toHaveLength(0);
    // A personal push for nobody is dropped.
    queueTalk(push({ kind: "inbox", scope: "personal", userIds: [] }));
    expect(seen).toHaveLength(1);
  });

  it("a comment and a reply push to the task; a mention also pushes to the bell", async () => {
    const { task } = setup();
    const first = await postTaskComment(kevin, task, "Slab pour moved to Tuesday", null);
    if (!first.ok) throw new Error(first.message);
    expect(seen).toEqual([
      expect.objectContaining({
        kind: "comment",
        scope: "task",
        projectId: task.project_id,
        taskId: task.id,
        entityId: first.comment.id,
        actorId: KEVIN,
      }),
    ]);

    seen = [];
    const reply = await postTaskComment(
      sara,
      task,
      `Noted @[Kevin Ramdial](${KEVIN}), I will tell the crew`,
      first.comment.id
    );
    if (!reply.ok) throw new Error(reply.message);
    const kinds = seen.map((p) => `${p.kind}:${p.scope}`);
    expect(kinds).toContain("reply:task");
    // Kevin was mentioned: his bell and Needs my input are told.
    expect(seen).toContainEqual(
      expect.objectContaining({ kind: "inbox", scope: "personal", userIds: [KEVIN] })
    );
    expect(seen.find((p) => p.kind === "reply")).toMatchObject({
      taskId: task.id,
      userIds: [KEVIN],
    });
  });

  it("an input request and its answer push to the task and to both people", async () => {
    const { task } = setup();
    const res = await createInputRequest(
      kevin,
      {
        taskId: task.id,
        version: getTask(task.id)!.version,
        toUserId: SARA,
        question: "Which concrete mix?",
        deadline: "2026-12-08",
        blocking: false,
      },
      TODAY
    );
    if (!res.ok) throw new Error(res.message);
    expect(seen.find((p) => p.kind === "request")).toMatchObject({
      scope: "task",
      taskId: task.id,
      entityId: res.request.id,
      userIds: [KEVIN, SARA],
    });
    // Sara's bell: the notification for her.
    expect(seen).toContainEqual(
      expect.objectContaining({ kind: "inbox", scope: "personal", userIds: [SARA] })
    );

    seen = [];
    const answered = await moveRequest(sara, res.request.id, "answer", "32 MPa");
    if (!answered.ok) throw new Error(answered.message);
    expect(seen.find((p) => p.kind === "answer")).toMatchObject({
      taskId: task.id,
      actorId: SARA,
      userIds: [KEVIN, SARA],
    });
    // Kevin is told of the answer; Sara's notice is marked read on her other tabs.
    const personal = seen.filter((p) => p.scope === "personal").flatMap((p) => p.userIds);
    expect(personal).toEqual(expect.arrayContaining([KEVIN, SARA]));
  });

  it("reading notices pushes to that person's other tabs", () => {
    pushNotification({
      org_id: DEMO_ORG_ID,
      user_id: SARA,
      title: "Hello",
      body: "",
      event_key: "member.added",
      project_id: null,
      entity_type: null,
      entity_id: null,
      channels: ["in_app"],
    });
    seen = [];
    markAllRead(SARA);
    expect(seen).toEqual([
      expect.objectContaining({ kind: "inbox", scope: "personal", userIds: [SARA] }),
    ]);
  });
});
