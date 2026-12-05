import { beforeEach, describe, expect, it, vi } from "vitest";

const ANYA = "00000000-0000-4000-8000-000000000101";

const session = {
  sub: ANYA,
  email: "admin@pm-tu.local",
  full_name: "Anya Admin",
  org_id: "00000000-0000-4000-8000-000000000001",
  role_name: "Project Manager",
  status: "active",
};

const { audit, deniedKeys, acl } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  deniedKeys: new Set<string>(),
  acl: { write: true },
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
vi.mock("@/lib/permissions/project-acl", () => ({
  canViewProject: () => true,
  canWriteProject: () => acl.write,
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async (row: Record<string, unknown>) => {
    audit.push(row);
  },
}));
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/schedule/progress", async (orig) => ({
  ...(await orig<typeof import("@/lib/schedule/progress")>()),
  // Monday 15 June 2026.
  tzDateIso: () => "2026-06-15",
}));

import { DEMO_ORG_ID } from "@/lib/permissions";
import type { RecurrencePattern } from "@/lib/schedule/recurrence";
import { getMeetingNote, noteLinkForTask } from "@/modules/notes/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { addResource, listAssignments } from "@/modules/schedule/import/store";
import {
  createRecurringTaskAction,
  getRecurrenceEditorAction,
  occurrenceNoteAction,
  previewRecurrenceAction,
  updateRecurrenceAction,
} from "@/modules/schedule/recurrence-actions";
import { getRecurrence } from "@/modules/schedule/recurrence-store";
import {
  addComment,
  getTask,
  getTaskIncludingDeleted,
  listComments,
  listTasks,
  updateTask,
  type Task,
} from "@/modules/tasks/store";

session.org_id = DEMO_ORG_ID;

const MONDAYS: RecurrencePattern = {
  frequency: "weekly",
  interval: 1,
  weekdays: [1],
  start: "2026-06-01",
  end: { kind: "count", count: 6 },
  durationDays: 1,
  nonWorking: "next",
};

function newProject() {
  return createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: `Recurring ${crypto.randomUUID().slice(0, 8)}`,
    creator: { id: ANYA, name: "Anya Admin" },
  }).project;
}

async function weeklySeries(pattern: RecurrencePattern = MONDAYS, resourceIds: string[] = []) {
  const project = newProject();
  const res = await createRecurringTaskAction({
    projectId: project.id,
    title: "Site meeting",
    pattern,
    resourceIds,
  });
  if (!res.ok) throw new Error(res.error);
  const summary = res.tasks[0]!;
  const occurrences = () =>
    listTasks(project.id)
      .filter((t) => t.recurrence_id === res.recurrenceId && t.occurrence_index != null)
      .sort((a, b) => (a.start_date ?? "").localeCompare(b.start_date ?? ""));
  return { project, res, summary, occurrences };
}

const dates = (tasks: Task[]) => tasks.map((t) => t.start_date);

beforeEach(() => {
  audit.length = 0;
  deniedKeys.clear();
  acl.write = true;
});

describe("createRecurringTaskAction", () => {
  it("makes a summary task with one normal subtask per occurrence, in one audited action", async () => {
    const { project, res, summary, occurrences } = await weeklySeries();
    expect(res.ok && res.summary).toBe("Adds 6, removes 0, keeps 0");
    expect(summary).toMatchObject({
      title: "Site meeting",
      recurrence_id: res.ok ? res.recurrenceId : "",
      occurrence_index: null,
      start_date: "2026-06-01",
      end_date: "2026-07-06",
      description: "Every week on Mon, 6 times",
    });
    const occ = occurrences();
    expect(dates(occ)).toEqual(["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-22", "2026-06-29", "2026-07-06"]);
    expect(occ.map((t) => [t.title, t.occurrence_index, t.parent_id])).toEqual(
      [1, 2, 3, 4, 5, 6].map((i) => [`Site meeting ${i}`, i, summary.id])
    );
    expect(occ.every((t) => t.status === "todo" && t.end_date === t.start_date)).toBe(true);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "create",
      entity_type: "task_recurrence",
      entity_label: "Site meeting",
      project_id: project.id,
      after_data: { pattern: "Every week on Mon, 6 times", added: 6, weekdays: 2 },
    });
  });

  it("moves an occurrence off a holiday and gives the series' resources to each one", async () => {
    const project = newProject();
    const crane = addResource({
      id: crypto.randomUUID(),
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      msp_uid: null,
      name: "Site engineer",
      type: "work",
      user_id: ANYA,
      calendar_id: null,
    });
    const pattern: RecurrencePattern = {
      ...MONDAYS,
      start: "2026-08-24",
      end: { kind: "count", count: 2 },
    };
    const preview = await previewRecurrenceAction({ projectId: project.id, title: "Safety walk", pattern });
    expect(preview.ok && preview.preview.moves).toEqual(["Mon 31 Aug 2026 → Moved to Tue: Independence Day"]);
    expect(preview.ok && preview.preview.adds.map((a) => [a.start, a.note])).toEqual([
      ["2026-08-24", null],
      ["2026-09-01", "Moved to Tue: Independence Day"],
    ]);
    const res = await createRecurringTaskAction({
      projectId: project.id,
      title: "Safety walk",
      pattern,
      resourceIds: [crane.id],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const occ = res.tasks.slice(1);
    expect(dates(occ)).toEqual(["2026-08-24", "2026-09-01"]);
    for (const t of occ) {
      expect(listAssignments(project.id, t.id).map((a) => [a.resource_id, a.units])).toEqual([[crane.id, 1]]);
      expect(t).toMatchObject({ assignee_id: ANYA, assignee_name: "Site engineer" });
    }
  });

  it("needs schedule.edit and a project the person can change", async () => {
    const project = newProject();
    deniedKeys.add("schedule.edit");
    await expect(
      createRecurringTaskAction({ projectId: project.id, title: "Site meeting", pattern: MONDAYS })
    ).rejects.toThrow(/schedule.edit/);
    deniedKeys.clear();
    acl.write = false;
    const res = await createRecurringTaskAction({ projectId: project.id, title: "Site meeting", pattern: MONDAYS });
    expect(res).toMatchObject({ ok: false, error: "You can view this project but not change its schedule." });
    expect(listTasks(project.id)).toEqual([]);
  });

  it("refuses a pattern with no occurrences", async () => {
    const project = newProject();
    const res = await createRecurringTaskAction({
      projectId: project.id,
      title: "Site meeting",
      pattern: { ...MONDAYS, weekdays: [] },
    });
    expect(res).toMatchObject({ ok: false, error: "Pick at least one weekday." });
  });
});

describe("updateRecurrenceAction: pattern edit keeps started occurrences", () => {
  it("previews, then moves only future untouched occurrences", async () => {
    const { project, res, summary, occurrences } = await weeklySeries();
    if (!res.ok) return;
    const [o1, o2, o3] = occurrences();
    // Done, half done (with actuals), and today's with a comment.
    updateTask(o1!.id, { status: "done", progress: 100, actual_start: "2026-06-01", actual_finish: "2026-06-01" });
    updateTask(o2!.id, { status: "in_progress", progress: 40, actual_start: "2026-06-08" });
    addComment({ task_id: o3!.id, author_id: ANYA, author_name: "Anya Admin", body: "Crane moved to Thursday." });
    const before = new Map([o1!, o2!, o3!].map((t) => [t.id, { ...t }]));

    const tuesdays: RecurrencePattern = { ...MONDAYS, weekdays: [2] };
    const preview = await previewRecurrenceAction({
      projectId: project.id,
      recurrenceId: res.recurrenceId,
      pattern: tuesdays,
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.preview.summary).toBe("Adds 4, removes 3, keeps 3 (1 finished, 1 started, 1 has comments)");
    expect(preview.preview.keeps.map((k) => [k.title, k.reason])).toEqual([
      ["Site meeting 1", "finished"],
      ["Site meeting 2", "started"],
      ["Site meeting 3", "has comments"],
    ]);
    expect(preview.preview.removes.map((r) => r.start)).toEqual(["2026-06-22", "2026-06-29", "2026-07-06"]);
    expect(preview.preview.adds.map((a) => [a.title, a.start])).toEqual([
      ["Site meeting 4", "2026-06-16"],
      ["Site meeting 5", "2026-06-23"],
      ["Site meeting 6", "2026-06-30"],
      ["Site meeting 7", "2026-07-07"],
    ]);

    audit.length = 0;
    const saved = await updateRecurrenceAction({
      recurrenceId: res.recurrenceId,
      version: 1,
      pattern: tuesdays,
      expected: preview.preview.counts,
    });
    expect(saved).toMatchObject({ ok: true, summary: preview.preview.summary });
    if (!saved.ok) return;

    // Started and finished occurrences, their actuals and comments: untouched.
    for (const [id, was] of before) {
      const now = getTask(id)!;
      expect(now.version).toBe(was.version);
      expect([now.title, now.start_date, now.end_date, now.progress, now.status, now.actual_start ?? null]).toEqual([
        was.title,
        was.start_date,
        was.end_date,
        was.progress,
        was.status,
        was.actual_start ?? null,
      ]);
    }
    expect(listComments(o3!.id).map((c) => c.body)).toEqual(["Crane moved to Thursday."]);
    expect(saved.removedIds).toHaveLength(3);
    for (const id of saved.removedIds) expect(getTaskIncludingDeleted(id)?.deleted_at).toBeTruthy();
    expect(dates(occurrences())).toEqual([
      "2026-06-01",
      "2026-06-08",
      "2026-06-15",
      "2026-06-16",
      "2026-06-23",
      "2026-06-30",
      "2026-07-07",
    ]);
    expect(getTask(summary.id)).toMatchObject({
      start_date: "2026-06-01",
      end_date: "2026-07-07",
      description: "Every week on Tue, 6 times",
    });
    expect(getRecurrence(res.recurrenceId)).toMatchObject({ version: 2, weekdays: 4 });

    // One audit row for the change itself (task rows are audited by persistence).
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "update",
      entity_type: "task_recurrence",
      entity_id: res.recurrenceId,
      before_data: { pattern: "Every week on Mon, 6 times", weekdays: 2 },
      after_data: {
        pattern: "Every week on Tue, 6 times",
        weekdays: 4,
        added: 4,
        removed: 3,
        kept: 3,
        kept_reasons: { finished: 1, started: 1, activity: 1 },
      },
      changed_fields: ["weekdays"],
    });
  });

  it("refuses a stale version, and a save whose outcome differs from the preview", async () => {
    const { res, occurrences } = await weeklySeries();
    if (!res.ok) return;
    const stale = await updateRecurrenceAction({
      recurrenceId: res.recurrenceId,
      version: 7,
      pattern: { ...MONDAYS, weekdays: [3] },
    });
    expect(stale).toMatchObject({ ok: false, conflict: true });

    // Someone starts an occurrence after the preview was shown.
    updateTask(occurrences()[4]!.id, { status: "in_progress", progress: 10 });
    const moved = await updateRecurrenceAction({
      recurrenceId: res.recurrenceId,
      version: 1,
      pattern: { ...MONDAYS, weekdays: [3] },
      expected: { adds: 4, removes: 3, keeps: 2 },
    });
    expect(moved.ok).toBe(false);
    expect(!moved.ok && moved.error).toBe(
      "The series changed while you were editing: now it adds 4, removes 3, keeps 3 (2 past, 1 started). Check and save again."
    );
    expect(!moved.ok && moved.preview?.counts).toEqual({ adds: 4, removes: 3, keeps: 3 });
    expect(getRecurrence(res.recurrenceId)?.version).toBe(1);
  });

  it("keeps occurrences that still fit, retimes them and renames the series", async () => {
    const { res, summary, occurrences } = await weeklySeries();
    if (!res.ok) return;
    const ids = occurrences().map((t) => t.id);
    const saved = await updateRecurrenceAction({
      recurrenceId: res.recurrenceId,
      version: 1,
      title: "Progress meeting",
      pattern: { ...MONDAYS, durationDays: 2 },
    });
    expect(saved).toMatchObject({ ok: true, removedIds: [] });
    const occ = occurrences();
    expect(occ.map((t) => t.id)).toEqual(ids);
    expect(occ.map((t) => [t.title, t.start_date, t.end_date])).toEqual([
      // Past ones stay as they were.
      ["Site meeting 1", "2026-06-01", "2026-06-01"],
      ["Site meeting 2", "2026-06-08", "2026-06-08"],
      ["Progress meeting 3", "2026-06-15", "2026-06-16"],
      ["Progress meeting 4", "2026-06-22", "2026-06-23"],
      ["Progress meeting 5", "2026-06-29", "2026-06-30"],
      ["Progress meeting 6", "2026-07-06", "2026-07-07"],
    ]);
    expect(getTask(summary.id)).toMatchObject({ title: "Progress meeting", end_date: "2026-07-07" });
  });

  it("hands new default resources only to untouched occurrences that had the old ones", async () => {
    const project = newProject();
    const mk = (name: string) =>
      addResource({
        id: crypto.randomUUID(),
        org_id: DEMO_ORG_ID,
        project_id: project.id,
        msp_uid: null,
        name,
        type: "work",
        user_id: null,
        calendar_id: null,
      });
    const a = mk("Foreman");
    const b = mk("Safety officer");
    const res = await createRecurringTaskAction({
      projectId: project.id,
      title: "Safety walk",
      pattern: MONDAYS,
      resourceIds: [a.id],
    });
    if (!res.ok) throw new Error(res.error);
    const occ = res.tasks.slice(1);
    const saved = await updateRecurrenceAction({
      recurrenceId: res.recurrenceId,
      version: 1,
      pattern: MONDAYS,
      resourceIds: [b.id],
    });
    expect(saved.ok).toBe(true);
    const who = (t: Task) => listAssignments(project.id, t.id).map((x) => x.resource_id);
    // Past occurrences keep the foreman; future ones get the safety officer.
    expect(occ.map(who)).toEqual([[a.id], [a.id], [b.id], [b.id], [b.id], [b.id]]);
  });
});

describe("getRecurrenceEditorAction", () => {
  it("shows the series from the summary and from an occurrence", async () => {
    const { res, summary, occurrences } = await weeklySeries();
    if (!res.ok) return;
    const fromSummary = await getRecurrenceEditorAction(summary.id);
    expect(fromSummary).toMatchObject({
      occurrenceIndex: null,
      canEdit: true,
      today: "2026-06-15",
      recurrence: { id: res.recurrenceId, version: 1, title: "Site meeting", patternText: "Every week on Mon, 6 times" },
    });
    expect(fromSummary?.recurrence?.occurrences).toHaveLength(6);
    const fromOccurrence = await getRecurrenceEditorAction(occurrences()[2]!.id);
    expect(fromOccurrence).toMatchObject({ occurrenceIndex: 3, recurrence: { id: res.recurrenceId } });
  });
});

describe("occurrenceNoteAction", () => {
  it("starts a meeting note for an occurrence once, then opens the same one", async () => {
    const { project, occurrences } = await weeklySeries();
    const occ = occurrences()[3]!;
    const first = await occurrenceNoteAction(occ.id);
    expect(first).toMatchObject({ ok: true, created: true });
    if (!first.ok) return;
    const note = getMeetingNote(first.noteId)!;
    expect(note).toMatchObject({ title: "Site meeting 4", meeting_date: "2026-06-22", project_id: project.id });
    expect(note.body).toContain(`[Site meeting 4](/projects/${project.id}/tasks?task=${occ.id})`);
    expect(noteLinkForTask(occ.id)?.note_id).toBe(note.id);
    const again = await occurrenceNoteAction(occ.id);
    expect(again).toEqual({ ok: true, noteId: note.id, created: false });
  });

  it("does not start notes for people who cannot", async () => {
    const { occurrences } = await weeklySeries();
    deniedKeys.add("meetings.create");
    const res = await occurrenceNoteAction(occurrences()[0]!.id);
    expect(res).toMatchObject({ ok: false });
  });

  it("keeps an occurrence with meeting notes when the pattern moves", async () => {
    const { res, occurrences } = await weeklySeries();
    if (!res.ok) return;
    const occ = occurrences()[4]!;
    await occurrenceNoteAction(occ.id);
    const preview = await previewRecurrenceAction({
      projectId: occ.project_id,
      recurrenceId: res.recurrenceId,
      pattern: { ...MONDAYS, weekdays: [3] },
    });
    expect(preview.ok && preview.preview.keeps.map((k) => [k.title, k.reason])).toContainEqual([
      "Site meeting 5",
      "has meeting notes",
    ]);
  });
});
