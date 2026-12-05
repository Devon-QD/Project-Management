"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { listLocalUsers } from "@/lib/auth/local-users";
import { formatDayMonth } from "@/lib/format";
import {
  hasPermission,
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import {
  ensureSqlSotHydrated,
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import {
  lineTaskIds,
  parseActionItem,
  type NoteMember,
} from "@/modules/notes/action-items";
import {
  NOTE_ATTENDEES_MAX,
  NOTE_BODY_MAX,
  NOTE_TITLE_MAX,
  addNoteTaskLink,
  createMeetingNote,
  getMeetingNote,
  getMeetingNoteIncludingDeleted,
  listMeetingNotes,
  listNoteTaskLinks,
  listProjectNoteTaskLinks,
  restoreMeetingNote,
  softDeleteMeetingNote,
  updateMeetingNote,
  type MeetingNote,
} from "@/modules/notes/store";
import { getProject, listProjectMembers } from "@/modules/projects/store";
import { createTaskAction, setAssigneeAction } from "@/modules/tasks/actions";
import { getTaskIncludingDeleted, type Task } from "@/modules/tasks/store";

const NOTE_KEYS = new Set(["meeting_notes", "meeting_note_task_links"]);

async function freshNotes() {
  await ensureSqlSotHydrated();
  await reloadSqlCollections(NOTE_KEYS, { force: true });
}

export type NoteTaskChip = {
  link_id: string;
  note_id: string;
  task_id: string;
  line_text: string;
  created_at: string;
  task: {
    id: string;
    title: string;
    status: Task["status"];
    assignee_name: string | null;
    end_date: string | null;
    deleted: boolean;
  } | null;
};

export type NotesPayload = {
  projectId: string;
  notes: MeetingNote[];
  links: NoteTaskChip[];
  members: NoteMember[];
  can: {
    create: boolean;
    edit: boolean;
    delete: boolean;
    createTasks: boolean;
    assignTasks: boolean;
  };
  today: string;
  viewer: { id: string; name: string };
};

function chipFor(link: ReturnType<typeof listNoteTaskLinks>[number]): NoteTaskChip {
  const t = getTaskIncludingDeleted(link.task_id);
  return {
    link_id: link.id,
    note_id: link.note_id,
    task_id: link.task_id,
    line_text: link.line_text,
    created_at: link.created_at,
    task: t
      ? {
          id: t.id,
          title: t.title,
          status: t.status,
          assignee_name: t.assignee_name ?? null,
          end_date: t.end_date ?? null,
          deleted: Boolean(t.deleted_at),
        }
      : null,
  };
}

/** The project team, with current names and e-mails, for attendees and @names. */
function projectPeople(projectId: string, orgId: string): NoteMember[] {
  const users = new Map(
    listLocalUsers()
      .filter((u) => u.org_id === orgId)
      .map((u) => [u.id, u])
  );
  const seen = new Set<string>();
  const out: NoteMember[] = [];
  for (const m of listProjectMembers(projectId)) {
    if (seen.has(m.user_id)) continue;
    seen.add(m.user_id);
    const u = users.get(m.user_id);
    if (u && (u.status === "deactivated" || u.status === "locked")) continue;
    out.push({ id: m.user_id, name: u?.full_name ?? m.user_name, email: u?.email ?? null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function projectInOrg(projectId: string, orgId: string) {
  const project = getProject(projectId);
  return project && project.org_id === orgId ? project : null;
}

function denied(err: unknown) {
  return err instanceof PermissionDeniedError;
}

export async function getMeetingNotesAction(projectId: string): Promise<
  { ok: true; data: NotesPayload } | { ok: false; error: string }
> {
  const session = await requireSession();
  await requirePermission(session, "meetings.view", { projectId });
  await freshNotes();
  if (!projectInOrg(projectId, session.org_id)) {
    return { ok: false, error: "Project not found." };
  }
  const opts = { projectId };
  return {
    ok: true,
    data: {
      projectId,
      notes: listMeetingNotes(projectId),
      links: listProjectNoteTaskLinks(projectId).map(chipFor),
      members: projectPeople(projectId, session.org_id),
      can: {
        create: hasPermission(session, "meetings.create", opts),
        edit: hasPermission(session, "meetings.edit", opts),
        delete: hasPermission(session, "meetings.delete", opts),
        createTasks: hasPermission(session, "tasks.create", opts),
        assignTasks: hasPermission(session, "tasks.edit", { ...opts, scopeNeeded: "project" }),
      },
      today: tzDateIso(),
      viewer: { id: session.sub, name: session.full_name },
    },
  };
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-05");

const createSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().max(NOTE_TITLE_MAX).optional(),
  meeting_date: isoDate.optional(),
  body: z.string().max(NOTE_BODY_MAX).optional(),
});

export async function createMeetingNoteAction(input: z.input<typeof createSchema>) {
  const session = await requireSession();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid note" };
  }
  const { projectId } = parsed.data;
  await requirePermission(session, "meetings.create", {
    projectId,
    entityType: "meeting_note",
  });
  await freshNotes();
  if (!projectInOrg(projectId, session.org_id)) {
    return { ok: false as const, error: "Project not found." };
  }
  const team = projectPeople(projectId, session.org_id);
  const note = createMeetingNote({
    org_id: session.org_id,
    project_id: projectId,
    title: parsed.data.title?.trim() || "Meeting notes",
    meeting_date: parsed.data.meeting_date ?? tzDateIso(),
    // Whoever starts the note was at the meeting, when they are on the team.
    attendee_ids: team.some((m) => m.id === session.sub) ? [session.sub] : [],
    body: parsed.data.body ?? "",
    actor: { id: session.sub, name: session.full_name },
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "meeting_note",
    entity_id: note.id,
    entity_label: note.title,
    project_id: note.project_id,
  });
  await flushPersistence(null);
  return { ok: true as const, note };
}

const saveSchema = z.object({
  noteId: z.string().uuid(),
  version: z.number().int().min(1),
  title: z.string().max(NOTE_TITLE_MAX).optional(),
  meeting_date: isoDate.optional(),
  attendee_ids: z.array(z.string().min(1).max(80)).max(NOTE_ATTENDEES_MAX).optional(),
  body: z.string().max(NOTE_BODY_MAX, "This note is too long to save.").optional(),
});

export type SaveNoteResult =
  | { ok: true; note: MeetingNote; changed: string[] }
  | {
      ok: false;
      error: "conflict";
      message: string;
      note: MeetingNote;
    }
  | { ok: false; error: "not_found" | "invalid" | "forbidden"; message: string };

/** Autosave. A stale `version` returns the stored note and saves nothing. */
export async function saveMeetingNoteAction(
  input: z.input<typeof saveSchema>
): Promise<SaveNoteResult> {
  const session = await requireSession();
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid",
      message: parsed.error.issues[0]?.message ?? "Invalid note",
    };
  }
  const data = parsed.data;
  await freshNotes();
  const current = getMeetingNote(data.noteId);
  if (!current || current.org_id !== session.org_id) {
    return { ok: false, error: "not_found", message: "This note was deleted." };
  }
  try {
    await requirePermission(session, "meetings.edit", {
      projectId: current.project_id,
      entityType: "meeting_note",
      entityId: current.id,
    });
  } catch (err) {
    if (denied(err)) {
      return { ok: false, error: "forbidden", message: "You can read these notes but not edit them." };
    }
    throw err;
  }
  if (data.attendee_ids) {
    // Project members, or people already on the note (they may have left
    // the team since; saving the body must not fail on that).
    const allowed = new Set([
      ...projectPeople(current.project_id, session.org_id).map((m) => m.id),
      ...current.attendee_ids,
    ]);
    const bad = data.attendee_ids.find((id) => !allowed.has(id));
    if (bad) {
      return {
        ok: false,
        error: "invalid",
        message: "Attendees must be members of this project.",
      };
    }
  }
  const res = updateMeetingNote(
    data.noteId,
    {
      title: data.title,
      meeting_date: data.meeting_date,
      attendee_ids: data.attendee_ids,
      body: data.body,
    },
    data.version,
    { id: session.sub, name: session.full_name }
  );
  if (!res.ok) {
    if (res.error === "conflict") {
      return {
        ok: false,
        error: "conflict",
        message: `${res.note.updated_by_name || "Someone else"} saved this note while you were editing. Your last changes were not saved, so nothing of theirs was overwritten.`,
        note: res.note,
      };
    }
    return { ok: false, error: "not_found", message: "This note was deleted." };
  }
  if (res.changed.length) {
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "meeting_note",
      entity_id: res.note.id,
      entity_label: res.note.title,
      project_id: res.note.project_id,
      changed_fields: res.changed,
    });
    await flushPersistence(null);
  }
  return { ok: true, note: res.note, changed: res.changed };
}

export async function deleteMeetingNoteAction(input: { noteId: string; version: number }) {
  const session = await requireSession();
  const parsed = z
    .object({ noteId: z.string().uuid(), version: z.number().int().min(1) })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid", message: "Invalid note" };
  await freshNotes();
  const current = getMeetingNote(parsed.data.noteId);
  if (!current || current.org_id !== session.org_id) {
    return { ok: false as const, error: "not_found", message: "This note was already deleted." };
  }
  await requirePermission(session, "meetings.delete", {
    projectId: current.project_id,
    entityType: "meeting_note",
    entityId: current.id,
  });
  const res = softDeleteMeetingNote(current.id, parsed.data.version, {
    id: session.sub,
    name: session.full_name,
  });
  if (!res.ok) {
    return res.error === "conflict"
      ? {
          ok: false as const,
          error: "conflict",
          message: "Someone changed this note just now. Reload it before deleting.",
          note: res.note,
        }
      : { ok: false as const, error: "not_found", message: "This note was already deleted." };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "meeting_note",
    entity_id: res.note.id,
    entity_label: res.note.title,
    project_id: res.note.project_id,
  });
  await flushPersistence(null);
  return { ok: true as const, noteId: res.note.id };
}

export async function restoreMeetingNoteAction(input: { noteId: string }) {
  const session = await requireSession();
  const parsed = z.object({ noteId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "Invalid note" };
  await freshNotes();
  const current = getMeetingNoteIncludingDeleted(parsed.data.noteId);
  if (!current || current.org_id !== session.org_id) {
    return { ok: false as const, error: "Note not found." };
  }
  await requirePermission(session, "meetings.delete", {
    projectId: current.project_id,
    entityType: "meeting_note",
    entityId: current.id,
  });
  const note = restoreMeetingNote(current.id, { id: session.sub, name: session.full_name });
  if (!note) return { ok: false as const, error: "This note is not deleted." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "restore",
    entity_type: "meeting_note",
    entity_id: note.id,
    entity_label: note.title,
    project_id: note.project_id,
  });
  await flushPersistence(null);
  return { ok: true as const, note };
}

// ------------------------------------------------------- Convert to task

const convertSchema = z.object({
  noteId: z.string().uuid(),
  items: z
    .array(
      z.object({
        /** 0-based line in the note body. */
        line: z.number().int().min(0).max(100_000),
        /** The whole line as the editor has it now. */
        text: z.string().max(4000),
        /** Selected words, when converting a selection. */
        selection: z.string().max(4000).nullish(),
      })
    )
    .min(1)
    .max(25),
});

export type ConvertedLine = {
  line: number;
  text: string;
  chip: NoteTaskChip;
  warnings: string[];
};

export type ConvertResult =
  | {
      ok: true;
      converted: ConvertedLine[];
      failed: { line: number; text: string; message: string }[];
    }
  | { ok: false; error: string };

function noteDescription(note: MeetingNote, line: string) {
  const plain = line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/, "")
    .replace(/\[[^\]\n]*\]\(\/projects\/[^)]+\/tasks\?task=[^)]+\)/g, "")
    .replace(/@\[([^\]\n]+)\]\([^)]+\)/g, "@$1")
    .trim();
  return [
    `From meeting notes “${note.title}” (${formatDayMonth(note.meeting_date)}):`,
    plain,
  ]
    .join("\n")
    .slice(0, 4000);
}

/**
 * Convert note lines to tasks through createTaskAction (tasks.create and the
 * project's write rules) and setAssigneeAction (tasks.edit). Each task links
 * back to the note; the pane then adds a task link to each line.
 */
export async function convertNoteLinesAction(
  input: z.input<typeof convertSchema>
): Promise<ConvertResult> {
  const session = await requireSession();
  const parsed = convertSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choose one or more lines to convert." };
  await freshNotes();
  const note = getMeetingNote(parsed.data.noteId);
  if (!note || note.org_id !== session.org_id) {
    return { ok: false, error: "This note was deleted." };
  }
  // The note line gets a task link, so this is an edit of the note.
  try {
    await requirePermission(session, "meetings.edit", {
      projectId: note.project_id,
      entityType: "meeting_note",
      entityId: note.id,
    });
  } catch (err) {
    if (denied(err)) return { ok: false, error: "You can read these notes but not edit them." };
    throw err;
  }
  try {
    await requirePermission(session, "tasks.create", {
      projectId: note.project_id,
      entityType: "task",
    });
  } catch (err) {
    if (denied(err)) return { ok: false, error: "You can't create tasks on this project." };
    throw err;
  }

  const members = projectPeople(note.project_id, session.org_id);
  const today = tzDateIso();
  const existing = listNoteTaskLinks(note.id);
  const converted: ConvertedLine[] = [];
  const failed: { line: number; text: string; message: string }[] = [];

  for (const item of parsed.data.items) {
    const selection = item.selection?.trim() || null;
    if (!selection && lineTaskIds(item.text).length) {
      failed.push({ line: item.line, text: item.text, message: "Already a task." });
      continue;
    }
    // A double click, or a retry before the line got its task link.
    const repeat = existing.find((l) => {
      if (l.line_text !== (selection ?? item.text)) return false;
      const t = getTaskIncludingDeleted(l.task_id);
      return Boolean(t && !t.deleted_at);
    });
    if (repeat) {
      converted.push({ line: item.line, text: item.text, chip: chipFor(repeat), warnings: [] });
      continue;
    }
    const p = parseActionItem(selection ?? item.text, {
      members,
      today,
      context: selection ? item.text : undefined,
    });
    if (!p.title) {
      failed.push({ line: item.line, text: item.text, message: "There are no words to use as a title." });
      continue;
    }
    const warnings: string[] = [];
    for (const name of p.ambiguous) {
      warnings.push(`@${name} matches more than one person, so nobody was assigned.`);
    }
    for (const name of p.unknown) {
      warnings.push(`@${name} is not on this project's team.`);
    }
    const fd = new FormData();
    fd.set("project_id", note.project_id);
    fd.set("title", p.title);
    fd.set("description", noteDescription(note, item.text));
    fd.set("priority", "medium");
    if (p.due) {
      fd.set("start_date", p.due < today ? p.due : today);
      fd.set("end_date", p.due);
    }
    let created: Awaited<ReturnType<typeof createTaskAction>>;
    try {
      created = await createTaskAction(fd);
    } catch (err) {
      if (denied(err)) return { ok: false, error: "You can't create tasks on this project." };
      throw err;
    }
    if (!created.ok) {
      failed.push({ line: item.line, text: item.text, message: created.error });
      continue;
    }
    let task = created.task;
    if (p.assignee) {
      try {
        const res = await setAssigneeAction({
          taskId: task.id,
          version: task.version,
          userId: p.assignee.id,
        });
        if (res.ok) task = res.task;
        else warnings.push(`Not assigned to ${p.assignee.name}: ${res.message}`);
      } catch (err) {
        if (!denied(err)) throw err;
        warnings.push(
          `Not assigned to ${p.assignee.name}: assigning tasks needs edit rights on this project's tasks.`
        );
      }
    }
    const link = addNoteTaskLink({
      note,
      task_id: task.id,
      line_text: selection ?? item.text,
      actor: { id: session.sub, name: session.full_name },
    });
    existing.push(link);
    await logAudit({
      session,
      org_id: session.org_id,
      action: "converted_to_task",
      entity_type: "meeting_note_task_link",
      entity_id: link.id,
      entity_label: task.title,
      project_id: note.project_id,
      after_data: { note_id: note.id, task_id: task.id, line_text: link.line_text },
    });
    converted.push({ line: item.line, text: item.text, chip: chipFor(link), warnings });
  }
  if (converted.length) await flushPersistence(null);
  return { ok: true, converted, failed };
}
