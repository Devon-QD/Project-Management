import { randomUUID } from "node:crypto";

import { persistentArray, touch } from "@/lib/persistence/state";

/**
 * Meeting notes (1.14.0): per-project notes with a title, a meeting date,
 * attendees and a Markdown body, edited in the notes pane beside Schedule,
 * Tasks and Documents. `version` goes up on every save so two editors'
 * autosaves cannot silently overwrite each other.
 */
export type MeetingNote = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  /** YYYY-MM-DD. */
  meeting_date: string;
  /** Project members' user ids, in the order they were added. */
  attendee_ids: string[];
  body: string;
  version: number;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
  deleted_at: string | null;
};

/** A task made from a note line ("Convert to task"). */
export type MeetingNoteTaskLink = {
  id: string;
  org_id: string;
  project_id: string;
  note_id: string;
  task_id: string;
  /** The line as it read when it was converted. */
  line_text: string;
  created_by: string;
  created_by_name: string;
  created_at: string;
};

export const NOTE_TITLE_MAX = 200;
export const NOTE_BODY_MAX = 100_000;
export const NOTE_ATTENDEES_MAX = 60;

const notes: MeetingNote[] = persistentArray<MeetingNote>(
  "meeting_notes",
  () => []
);

const links: MeetingNoteTaskLink[] = persistentArray<MeetingNoteTaskLink>(
  "meeting_note_task_links",
  () => []
);

/** Rows loaded from SQL may miss array fields or carry nulls. */
function normalise(note: MeetingNote): MeetingNote {
  if (!Array.isArray(note.attendee_ids)) note.attendee_ids = [];
  if (typeof note.body !== "string") note.body = "";
  if (!Number.isFinite(note.version) || note.version < 1) note.version = 1;
  return note;
}

function byRecent(a: MeetingNote, b: MeetingNote) {
  return (
    b.meeting_date.localeCompare(a.meeting_date) ||
    b.updated_at.localeCompare(a.updated_at)
  );
}

export function listMeetingNotes(projectId: string): MeetingNote[] {
  return notes
    .filter((n) => n.project_id === projectId && !n.deleted_at)
    .map(normalise)
    .sort(byRecent);
}

export function getMeetingNote(id: string): MeetingNote | null {
  const note = notes.find((n) => n.id === id && !n.deleted_at);
  return note ? normalise(note) : null;
}

export function getMeetingNoteIncludingDeleted(id: string): MeetingNote | null {
  const note = notes.find((n) => n.id === id);
  return note ? normalise(note) : null;
}

export function createMeetingNote(input: {
  org_id: string;
  project_id: string;
  title: string;
  meeting_date: string;
  attendee_ids?: string[];
  body?: string;
  actor: { id: string; name: string };
  /** Restores keep the original times. */
  created_at?: string;
  updated_at?: string;
}): MeetingNote {
  const now = new Date().toISOString();
  const row: MeetingNote = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title.trim().slice(0, NOTE_TITLE_MAX) || "Untitled note",
    meeting_date: input.meeting_date,
    attendee_ids: [...new Set(input.attendee_ids ?? [])].slice(
      0,
      NOTE_ATTENDEES_MAX
    ),
    body: (input.body ?? "").slice(0, NOTE_BODY_MAX),
    version: 1,
    created_by: input.actor.id,
    created_by_name: input.actor.name,
    created_at: input.created_at ?? now,
    updated_by: input.actor.id,
    updated_by_name: input.actor.name,
    updated_at: input.updated_at ?? input.created_at ?? now,
    deleted_at: null,
  };
  notes.push(row);
  touch("meeting_notes");
  return row;
}

export type MeetingNotePatch = Partial<
  Pick<MeetingNote, "title" | "meeting_date" | "attendee_ids" | "body">
>;

export type UpdateNoteResult =
  | { ok: true; note: MeetingNote; before: MeetingNote; changed: string[] }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "conflict"; note: MeetingNote };

/**
 * Apply a patch when `version` still matches. A stale version returns the
 * stored note so the editor can show what the other person saved.
 */
export function updateMeetingNote(
  id: string,
  patch: MeetingNotePatch,
  version: number,
  actor: { id: string; name: string }
): UpdateNoteResult {
  const note = getMeetingNote(id);
  if (!note) return { ok: false, error: "not_found" };
  if (note.version !== version) return { ok: false, error: "conflict", note };
  const before = { ...note, attendee_ids: [...note.attendee_ids] };
  const changed: string[] = [];
  if (patch.title !== undefined) {
    const title = patch.title.trim().slice(0, NOTE_TITLE_MAX) || "Untitled note";
    if (title !== note.title) {
      note.title = title;
      changed.push("title");
    }
  }
  if (patch.meeting_date !== undefined && patch.meeting_date !== note.meeting_date) {
    note.meeting_date = patch.meeting_date;
    changed.push("meeting_date");
  }
  if (patch.attendee_ids !== undefined) {
    const next = [...new Set(patch.attendee_ids)].slice(0, NOTE_ATTENDEES_MAX);
    if (next.join(",") !== note.attendee_ids.join(",")) {
      note.attendee_ids = next;
      changed.push("attendee_ids");
    }
  }
  if (patch.body !== undefined) {
    const body = patch.body.slice(0, NOTE_BODY_MAX);
    if (body !== note.body) {
      note.body = body;
      changed.push("body");
    }
  }
  if (!changed.length) return { ok: true, note, before, changed };
  note.version += 1;
  note.updated_by = actor.id;
  note.updated_by_name = actor.name;
  note.updated_at = new Date().toISOString();
  touch("meeting_notes");
  return { ok: true, note, before, changed };
}

export function softDeleteMeetingNote(
  id: string,
  version: number,
  actor: { id: string; name: string }
): UpdateNoteResult {
  const note = getMeetingNote(id);
  if (!note) return { ok: false, error: "not_found" };
  if (note.version !== version) return { ok: false, error: "conflict", note };
  const before = { ...note, attendee_ids: [...note.attendee_ids] };
  note.deleted_at = new Date().toISOString();
  note.version += 1;
  note.updated_by = actor.id;
  note.updated_by_name = actor.name;
  note.updated_at = note.deleted_at;
  touch("meeting_notes");
  return { ok: true, note, before, changed: ["deleted_at"] };
}

export function restoreMeetingNote(id: string, actor: { id: string; name: string }) {
  const note = getMeetingNoteIncludingDeleted(id);
  if (!note || !note.deleted_at) return null;
  note.deleted_at = null;
  note.version += 1;
  note.updated_by = actor.id;
  note.updated_by_name = actor.name;
  note.updated_at = new Date().toISOString();
  touch("meeting_notes");
  return note;
}

export function listNoteTaskLinks(noteId: string): MeetingNoteTaskLink[] {
  return links.filter((l) => l.note_id === noteId);
}

export function listProjectNoteTaskLinks(projectId: string): MeetingNoteTaskLink[] {
  return links.filter((l) => l.project_id === projectId);
}

/** The note a task was converted from, if any (latest link wins). */
export function noteLinkForTask(taskId: string): MeetingNoteTaskLink | null {
  let found: MeetingNoteTaskLink | null = null;
  for (const l of links) {
    if (l.task_id === taskId && (!found || l.created_at > found.created_at)) {
      found = l;
    }
  }
  return found;
}

export function addNoteTaskLink(input: {
  note: Pick<MeetingNote, "id" | "org_id" | "project_id">;
  task_id: string;
  line_text: string;
  actor: { id: string; name: string };
  created_at?: string;
}): MeetingNoteTaskLink {
  const existing = links.find(
    (l) => l.note_id === input.note.id && l.task_id === input.task_id
  );
  if (existing) return existing;
  const row: MeetingNoteTaskLink = {
    id: randomUUID(),
    org_id: input.note.org_id,
    project_id: input.note.project_id,
    note_id: input.note.id,
    task_id: input.task_id,
    line_text: input.line_text.slice(0, 1000),
    created_by: input.actor.id,
    created_by_name: input.actor.name,
    created_at: input.created_at ?? new Date().toISOString(),
  };
  links.push(row);
  touch("meeting_note_task_links");
  return row;
}
