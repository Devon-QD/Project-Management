import { beforeEach, describe, expect, it, vi } from "vitest";

import { ROLE_IDS } from "@/lib/permissions";
import type { SessionPayload } from "@/lib/auth/session";

/**
 * Handover actions with the real permission matrix and project ACL; only the
 * session, audit, domain events and mention alerts are stubbed.
 */
const { who, audit, events, mentions } = vi.hoisted(() => ({
  who: { current: null as SessionPayload | null },
  audit: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  mentions: [] as Record<string, unknown>[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => who.current,
}));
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
vi.mock("@/modules/mentions/service", () => ({
  processMentions: async (row: Record<string, unknown>) => {
    mentions.push(row);
    return [];
  },
}));

import {
  addHandoverNoteAction,
  changeHandoverNoteAction,
  getHandoverAction,
  handoverTaskOptionsAction,
  markHandoverSeenAction,
  setHandoverCollapsedAction,
} from "@/modules/handover/actions";
import { handoverAccessFor } from "@/modules/handover/server";
import {
  addProjectMember,
  createProjectFromWizard,
} from "@/modules/projects/store";
import { createTask } from "@/modules/tasks/store";

const ORG = "00000000-0000-4000-8000-0000000000aa";

function session(
  sub: string,
  full_name: string,
  role: "Admin" | "Project Manager" | "Site Staff" | "Viewer"
): SessionPayload {
  return {
    sub,
    email: `${sub}@pm-tu.local`,
    full_name,
    org_id: ORG,
    role_name: role,
    role_id: ROLE_IDS[role],
    status: "active",
    mfa_required: false,
    mfa_ok: true,
    sid: `sid-${sub}`,
    iat: 1,
    exp: 9_999_999_999,
  };
}

const kevin = session("kevin-pm", "Kevin Ramdial", "Project Manager");
const anya = session("anya-admin", "Anya Admin", "Admin");
const vince = session("vince-viewer", "Vince Viewer", "Viewer");
const pat = session("pat-pm", "Pat Planner", "Project Manager");
const sara = session("sara-site", "Sara Site", "Site Staff");
const outsider = {
  ...session("other-org", "Olly Other", "Admin"),
  org_id: "another-org",
};

function as(s: SessionPayload) {
  who.current = s;
}

/** Kevin's project: Pat sits on it as a team Viewer, Vince as a Member. */
function setup() {
  const project = createProjectFromWizard({
    org_id: ORG,
    name: `Handover ${Math.random().toString(36).slice(2, 8)}`,
    creator: { id: kevin.sub, name: kevin.full_name },
  }).project;
  addProjectMember({
    project_id: project.id,
    user_id: pat.sub,
    user_name: pat.full_name,
    project_role: "viewer",
  });
  addProjectMember({
    project_id: project.id,
    user_id: vince.sub,
    user_name: vince.full_name,
    project_role: "member",
  });
  const task = createTask({
    org_id: ORG,
    project_id: project.id,
    title: "Pour slab",
    start_date: "2026-12-07",
    end_date: "2026-12-09",
  });
  return { project, task };
}

beforeEach(() => {
  audit.length = 0;
  events.length = 0;
  mentions.length = 0;
  as(kevin);
});

describe("who may read and write handover notes", () => {
  it("follows the project team and the schedule/project edit rights", () => {
    const { project } = setup();
    // PM on the team: reads and writes.
    expect(handoverAccessFor(kevin, project.id)).toEqual({
      read: true,
      write: true,
    });
    // Org Admin without a seat: bypasses membership.
    expect(handoverAccessFor(anya, project.id)).toEqual({
      read: true,
      write: true,
    });
    // A PM by org role on a team Viewer seat: read only.
    expect(handoverAccessFor(pat, project.id)).toEqual({
      read: true,
      write: false,
    });
    // An org Viewer on a Member seat edits the schedule as a team member.
    expect(handoverAccessFor(vince, project.id)).toEqual({
      read: true,
      write: true,
    });
    // Not on the team: nothing.
    expect(handoverAccessFor(sara, project.id)).toEqual({
      read: false,
      write: false,
    });
  });

  it("refuses writes from read-only people and keeps the card from outsiders", async () => {
    const { project } = setup();
    as(pat);
    const res = await addHandoverNoteAction({
      projectId: project.id,
      body: "Not allowed",
    });
    expect(res).toMatchObject({ ok: false, error: "permission" });
    // The refusal is audited like any other permission denial.
    expect(audit).toContainEqual(
      expect.objectContaining({
        action: "permission_denied",
        entity_type: "project_handover_note",
      })
    );
    const snap = await getHandoverAction(project.id);
    expect(snap).toMatchObject({ canWrite: false, notes: [] });

    as(sara);
    expect(await getHandoverAction(project.id)).toBeNull();
    expect(
      await addHandoverNoteAction({ projectId: project.id, body: "Hi" })
    ).toMatchObject({
      ok: false,
      error: "not_found",
    });
    as(outsider);
    expect(await getHandoverAction(project.id)).toBeNull();
  });
});

describe("adding and changing notes", () => {
  it("adds a note linked to a task, audits it, alerts mentions and announces it", async () => {
    const { project, task } = setup();
    const res = await addHandoverNoteAction({
      projectId: project.id,
      body: `  Hold Pour slab until the vendor confirms receipt, @[Anya Admin](${anya.sub}).  `,
      taskId: task.id,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [note] = res.snapshot.notes;
    expect(note).toMatchObject({
      id: res.noteId,
      body: `Hold Pour slab until the vendor confirms receipt, @[Anya Admin](${anya.sub}).`,
      task_id: task.id,
      task_title: "Pour slab",
      author_id: kevin.sub,
      author_name: "Kevin Ramdial",
      state: "open",
    });
    expect(audit).toContainEqual(
      expect.objectContaining({
        action: "create",
        entity_type: "project_handover_note",
        entity_id: res.noteId,
        project_id: project.id,
        after_data: { body: note!.body, task_id: task.id },
      })
    );
    expect(mentions).toEqual([
      expect.objectContaining({
        source_type: "handover_note",
        source_id: res.noteId,
        source_label: project.name,
        project_id: project.id,
        text: note!.body,
      }),
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({
        event_key: "project.handover_note_added",
        project_id: project.id,
      })
    );
    // Your own note is not news to you.
    expect(res.snapshot.lastSeenAt).toBe(note!.created_at);
  });

  it("refuses an empty note, an overlong one and a task from another project", async () => {
    const { project } = setup();
    const other = setup();
    expect(
      await addHandoverNoteAction({ projectId: project.id, body: "   " })
    ).toMatchObject({
      ok: false,
      error: "invalid",
      message: "Write the note first.",
    });
    expect(
      await addHandoverNoteAction({
        projectId: project.id,
        body: "x".repeat(1001),
      })
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(
      await addHandoverNoteAction({
        projectId: project.id,
        body: "Wrong task",
        taskId: other.task.id,
      })
    ).toMatchObject({
      ok: false,
      error: "invalid",
      message: "That task is not on this project any more.",
    });
  });

  it("marks done, archives and restores with audit, and read-only people cannot", async () => {
    const { project } = setup();
    const added = await addHandoverNoteAction({
      projectId: project.id,
      body: "Crane permit expires Friday",
    });
    if (!added.ok) throw new Error("add failed");
    audit.length = 0;

    as(vince);
    const done = await changeHandoverNoteAction({
      noteId: added.noteId,
      change: "done",
    });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.snapshot.notes[0]).toMatchObject({
      state: "done",
      done_by: vince.sub,
      done_by_name: "Vince Viewer",
    });
    expect(audit).toContainEqual(
      expect.objectContaining({
        action: "done",
        entity_type: "project_handover_note",
        entity_id: added.noteId,
        before_data: { state: "open" },
        after_data: { state: "done" },
      })
    );

    as(pat);
    expect(
      await changeHandoverNoteAction({
        noteId: added.noteId,
        change: "archive",
      })
    ).toMatchObject({
      ok: false,
      error: "permission",
    });

    as(kevin);
    const archived = await changeHandoverNoteAction({
      noteId: added.noteId,
      change: "archive",
    });
    expect(archived.ok && archived.snapshot.notes[0]?.state).toBe("archived");
    // Already archived by someone else: no error, no second audit row.
    const before = audit.length;
    const again = await changeHandoverNoteAction({
      noteId: added.noteId,
      change: "done",
    });
    expect(again.ok).toBe(true);
    expect(audit.length).toBe(before);
    const restored = await changeHandoverNoteAction({
      noteId: added.noteId,
      change: "restore",
    });
    expect(restored.ok && restored.snapshot.notes[0]?.state).toBe("done");
    // Pat's refused archive is in the log too.
    expect(audit.map((a) => a.action)).toEqual([
      "done",
      "permission_denied",
      "archived",
      "restored",
    ]);
  });
});

describe("per-person card state", () => {
  it("remembers open or shut per person and counts the visit when opened", async () => {
    const { project } = setup();
    await addHandoverNoteAction({
      projectId: project.id,
      body: "Site gate code changed",
    });

    as(anya);
    const first = await getHandoverAction(project.id);
    // Never looked, one open note: the card starts open.
    expect(first).toMatchObject({ collapsed: false, lastSeenAt: null });
    expect(
      await setHandoverCollapsedAction({
        projectId: project.id,
        collapsed: true,
      })
    ).toMatchObject({ ok: true });
    expect((await getHandoverAction(project.id))?.collapsed).toBe(true);

    // Kevin's choice is his own.
    as(kevin);
    expect((await getHandoverAction(project.id))?.collapsed).toBe(false);

    as(anya);
    const opened = await setHandoverCollapsedAction({
      projectId: project.id,
      collapsed: false,
    });
    expect(opened.ok && opened.lastSeenAt).toBeTruthy();
    const seen = await markHandoverSeenAction(project.id);
    expect(seen.ok).toBe(true);
    expect((await getHandoverAction(project.id))?.lastSeenAt).toBe(
      seen.ok ? seen.lastSeenAt : null
    );
    // A view preference, not audited.
    expect(audit.some((a) => a.entity_type === "project_handover_read")).toBe(
      false
    );

    as(sara);
    expect(await markHandoverSeenAction(project.id)).toMatchObject({
      ok: false,
      error: "not_found",
    });
  });

  it("searches the project's tasks for the picker (writers only)", async () => {
    const { project } = setup();
    createTask({
      org_id: ORG,
      project_id: project.id,
      title: "Strip formwork",
    });
    const all = await handoverTaskOptionsAction({ projectId: project.id });
    expect(all.map((t) => t.title).sort()).toEqual([
      "Pour slab",
      "Strip formwork",
    ]);
    expect(
      (
        await handoverTaskOptionsAction({
          projectId: project.id,
          query: "pour",
        })
      ).map((t) => t.title)
    ).toEqual(["Pour slab"]);
    as(pat);
    expect(await handoverTaskOptionsAction({ projectId: project.id })).toEqual(
      []
    );
  });
});
