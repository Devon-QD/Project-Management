import { beforeEach, describe, expect, it, vi } from "vitest";

const ANYA = "00000000-0000-4000-8000-000000000101";
const KEVIN = "00000000-0000-4000-8000-000000000102";

const session = {
  sub: ANYA,
  email: "admin@pm-tu.local",
  full_name: "Anya Admin",
  org_id: "00000000-0000-4000-8000-000000000001",
  role_name: "Project Manager",
  status: "active",
};

const { audit, deniedKeys } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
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
vi.mock("@/modules/notifications/engine", () => ({
  notifyTaskUpdated: async () => {},
  notifyTaskAssigned: async () => {},
}));
vi.mock("@/modules/mentions/service", () => ({ processMentions: async () => [] }));
vi.mock("@/lib/schedule/progress", async (orig) => ({
  ...(await orig<typeof import("@/lib/schedule/progress")>()),
  // Wednesday 2 December 2026.
  tzDateIso: () => "2026-12-02",
}));

import { DEMO_ORG_ID } from "@/lib/permissions";
import { taskMarker } from "@/modules/notes/action-items";
import {
  convertNoteLinesAction,
  createMeetingNoteAction,
  getMeetingNotesAction,
  saveMeetingNoteAction,
} from "@/modules/notes/actions";
import { listNoteTaskLinks, noteLinkForTask } from "@/modules/notes/store";
import { taskNoteLinks } from "@/modules/notes/task-links";
import { addProjectMember, createProjectFromWizard } from "@/modules/projects/store";
import { getTask, listTasks } from "@/modules/tasks/store";

session.org_id = DEMO_ORG_ID;

async function setup(body: string) {
  const { project } = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: `Notes ${crypto.randomUUID().slice(0, 8)}`,
    creator: { id: ANYA, name: "Anya Admin" },
  });
  addProjectMember({
    project_id: project.id,
    user_id: KEVIN,
    user_name: "Kevin Ramdial",
    project_role: "member",
  });
  const res = await createMeetingNoteAction({ projectId: project.id, title: "Site meeting 4", body });
  if (!res.ok) throw new Error(res.error);
  return { project, note: res.note };
}

beforeEach(() => {
  audit.length = 0;
  deniedKeys.clear();
});

describe("meeting notes", () => {
  it("starts a note for today with its author as an attendee", async () => {
    const { project, note } = await setup("");
    expect(note).toMatchObject({
      title: "Site meeting 4",
      meeting_date: "2026-12-02",
      attendee_ids: [ANYA],
      version: 1,
    });
    expect(audit.at(-1)).toMatchObject({ action: "create", entity_type: "meeting_note" });
    const list = await getMeetingNotesAction(project.id);
    expect(list.ok && list.data.notes.map((n) => n.id)).toEqual([note.id]);
    expect(list.ok && list.data.members.map((m) => m.name)).toEqual(["Anya Admin", "Kevin Ramdial"]);
  });

  it("autosaves changed fields and refuses a stale version", async () => {
    const { note } = await setup("first");
    const mine = await saveMeetingNoteAction({ noteId: note.id, version: 1, body: "first\nsecond" });
    expect(mine).toMatchObject({ ok: true, changed: ["body"], note: { version: 2 } });
    expect(audit.at(-1)).toMatchObject({ action: "update", changed_fields: ["body"] });

    // Someone saving from an older copy gets the stored note back, unchanged.
    const stale = await saveMeetingNoteAction({ noteId: note.id, version: 1, body: "first\nother" });
    expect(stale).toMatchObject({ ok: false, error: "conflict", note: { version: 2, body: "first\nsecond" } });
    expect(!stale.ok && stale.message).toContain("Anya Admin saved this note");

    // Nothing changed: no new version, no audit row.
    const n = audit.length;
    const same = await saveMeetingNoteAction({ noteId: note.id, version: 2, body: "first\nsecond" });
    expect(same).toMatchObject({ ok: true, changed: [], note: { version: 2 } });
    expect(audit.length).toBe(n);
  });

  it("only takes attendees from the project team", async () => {
    const { note } = await setup("");
    const ok = await saveMeetingNoteAction({ noteId: note.id, version: 1, attendee_ids: [ANYA, KEVIN] });
    expect(ok).toMatchObject({ ok: true, note: { attendee_ids: [ANYA, KEVIN] } });
    const bad = await saveMeetingNoteAction({ noteId: note.id, version: 2, attendee_ids: [ANYA, "someone-else"] });
    expect(bad).toMatchObject({ ok: false, error: "invalid" });
  });

  it("lets readers read but not save", async () => {
    const { note } = await setup("");
    deniedKeys.add("meetings.edit");
    const res = await saveMeetingNoteAction({ noteId: note.id, version: 1, body: "x" });
    expect(res).toMatchObject({ ok: false, error: "forbidden" });
  });
});

describe("Convert to task", () => {
  const LINE = "- [ ] Book the crane @Kevin by Friday";

  it("makes a task with the person and date from the line, linked back to the note", async () => {
    const { project, note } = await setup(`Agenda\n${LINE}`);
    const res = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 1, text: LINE }] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.failed).toEqual([]);
    const [c] = res.converted;
    expect(c?.warnings).toEqual([]);
    const task = getTask(c!.chip.task_id)!;
    expect(task).toMatchObject({
      project_id: project.id,
      title: "Book the crane",
      assignee_id: KEVIN,
      assignee_name: "Kevin Ramdial",
      end_date: "2026-12-04",
    });
    expect(task.description).toContain("From meeting notes “Site meeting 4”");
    expect(c!.chip).toMatchObject({ note_id: note.id, line_text: LINE, task: { title: "Book the crane" } });
    expect(listNoteTaskLinks(note.id)).toHaveLength(1);
    expect(noteLinkForTask(task.id)?.note_id).toBe(note.id);
    expect(taskNoteLinks(project.id)[task.id]).toEqual({ noteId: note.id, noteTitle: "Site meeting 4" });
    expect(audit.map((a) => a.action)).toContain("converted_to_task");
  });

  it("does not make a second task for a line converted twice", async () => {
    const { project, note } = await setup(LINE);
    await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: LINE }] });
    const again = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: LINE }] });
    expect(again.ok && again.converted).toHaveLength(1);
    expect(listTasks(project.id).filter((t) => t.title === "Book the crane")).toHaveLength(1);

    const marked = `${LINE} ${taskMarker(project.id, listTasks(project.id)[0]!.id)}`;
    const done = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: marked }] });
    expect(done).toMatchObject({ ok: true, converted: [], failed: [{ message: "Already a task." }] });
  });

  it("converts a selection, taking the person and date from the rest of the line", async () => {
    const { note } = await setup(LINE);
    const res = await convertNoteLinesAction({
      noteId: note.id,
      items: [{ line: 0, text: LINE, selection: "Book the crane" }],
    });
    const task = res.ok ? getTask(res.converted[0]!.chip.task_id) : null;
    expect(task).toMatchObject({ title: "Book the crane", assignee_id: KEVIN, end_date: "2026-12-04" });
  });

  it("warns about names it could not assign", async () => {
    const line = "- [ ] Ask @Bob for the keys";
    const { note } = await setup(line);
    const res = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: line }] });
    expect(res.ok && res.converted[0]!.warnings).toEqual(["@Bob is not on this project's team."]);
    expect(res.ok && getTask(res.converted[0]!.chip.task_id)?.assignee_id).toBeFalsy();
  });

  it("needs permission to create tasks", async () => {
    const { project, note } = await setup(LINE);
    deniedKeys.add("tasks.create");
    const res = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: LINE }] });
    expect(res).toEqual({ ok: false, error: "You can't create tasks on this project." });
    expect(listTasks(project.id)).toEqual([]);
  });

  it("needs permission to edit the note", async () => {
    const { project, note } = await setup(LINE);
    deniedKeys.add("meetings.edit");
    const res = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: LINE }] });
    expect(res).toMatchObject({ ok: false });
    expect(listTasks(project.id)).toEqual([]);
  });

  it("still makes the task when assigning is not allowed, and says so", async () => {
    const { note } = await setup(LINE);
    deniedKeys.add("tasks.edit");
    const res = await convertNoteLinesAction({ noteId: note.id, items: [{ line: 0, text: LINE }] });
    expect(res.ok && res.converted).toHaveLength(1);
    expect(res.ok && res.converted[0]!.warnings[0]).toContain("Not assigned to Kevin Ramdial");
  });
});
