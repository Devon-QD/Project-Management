/**
 * Handover notes (1.13.0): the rules, with no server or persistence imports
 * so the card, the actions and the tests share them.
 *
 * A note is open until someone marks it done; a done note can be reopened.
 * Either can be archived (and restored), which takes it off the card.
 */

export const HANDOVER_BODY_MAX = 1000;

/** Done notes the card lists under the open ones before "Show all". */
export const HANDOVER_DONE_SHOWN = 3;

export type HandoverNote = {
  id: string;
  org_id: string;
  project_id: string;
  /** Text with `@[Name](userId)` mention tokens. */
  body: string;
  task_id: string | null;
  author_id: string;
  author_name: string;
  created_at: string;
  updated_at: string;
  done_at: string | null;
  done_by: string | null;
  done_by_name: string | null;
  archived_at: string | null;
  archived_by: string | null;
  archived_by_name: string | null;
};

/** Per person, per project: card open or shut, and when they last looked. */
export type HandoverRead = {
  id: string;
  org_id: string;
  project_id: string;
  user_id: string;
  /** null = never chosen. */
  collapsed: boolean | null;
  last_seen_at: string | null;
  updated_at: string;
};

export type HandoverState = "open" | "done" | "archived";

export const HANDOVER_CHANGES = [
  "done",
  "reopen",
  "archive",
  "restore",
] as const;
export type HandoverChange = (typeof HANDOVER_CHANGES)[number];

/** What the card gets: the note plus its task's title (if it still has one). */
export type HandoverNoteView = HandoverNote & {
  state: HandoverState;
  task_title: string | null;
};

export type HandoverAccess = { read: boolean; write: boolean };

/** Everything the card needs for one person on one project. */
export type HandoverSnapshot = {
  projectId: string;
  notes: HandoverNoteView[];
  /** Card collapsed for this person (their choice, or the default). */
  collapsed: boolean;
  /** When they last looked at the notes; null = never. */
  lastSeenAt: string | null;
  canWrite: boolean;
};

export function handoverState(
  note: Pick<HandoverNote, "done_at" | "archived_at">
): HandoverState {
  if (note.archived_at) return "archived";
  if (note.done_at) return "done";
  return "open";
}

/** Which changes make sense from a state (the card offers only these). */
export function allowedChanges(state: HandoverState): HandoverChange[] {
  switch (state) {
    case "open":
      return ["done", "archive"];
    case "done":
      return ["reopen", "archive"];
    case "archived":
      return ["restore"];
  }
}

export function changeAllowed(state: HandoverState, change: HandoverChange) {
  return allowedChanges(state).includes(change);
}

export const CHANGE_AUDIT_ACTION: Record<HandoverChange, string> = {
  done: "done",
  reopen: "reopened",
  archive: "archived",
  restore: "restored",
};

/** Plain words for the card's toast and the audit label. */
export const CHANGE_LABEL: Record<HandoverChange, string> = {
  done: "Marked done",
  reopen: "Reopened",
  archive: "Archived",
  restore: "Restored",
};

/**
 * Project members read; writing needs a seat that can write on the project
 * (not a team Viewer) and the right to edit its schedule or the project.
 */
export function handoverAccess(input: {
  canView: boolean;
  canWriteProject: boolean;
  editsSchedule: boolean;
  editsProject: boolean;
}): HandoverAccess {
  const read = input.canView;
  return {
    read,
    write:
      read &&
      input.canWriteProject &&
      (input.editsSchedule || input.editsProject),
  };
}

/** Clean a note body: trim, collapse runs of blank lines. */
export function cleanHandoverBody(body: string) {
  return body
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function newestFirst(a: string | null, b: string | null) {
  return (b ?? "").localeCompare(a ?? "");
}

/**
 * Open notes newest first, then done notes by when they were done, then
 * archived ones by when they were archived.
 */
export function sortHandoverNotes<T extends HandoverNote>(notes: T[]): T[] {
  const rank: Record<HandoverState, number> = { open: 0, done: 1, archived: 2 };
  return [...notes].sort((a, b) => {
    const sa = handoverState(a);
    const sb = handoverState(b);
    if (sa !== sb) return rank[sa] - rank[sb];
    if (sa === "done")
      return (
        newestFirst(a.done_at, b.done_at) ||
        newestFirst(a.created_at, b.created_at)
      );
    if (sa === "archived")
      return (
        newestFirst(a.archived_at, b.archived_at) ||
        newestFirst(a.created_at, b.created_at)
      );
    return newestFirst(a.created_at, b.created_at);
  });
}

/**
 * "New since your last visit": an open note someone else wrote after the
 * person last looked. Someone who has never looked sees every open note by
 * others as new.
 */
export function isNewSince(
  note: Pick<
    HandoverNote,
    "author_id" | "created_at" | "done_at" | "archived_at"
  >,
  lastSeenAt: string | null,
  viewerId: string | null
) {
  if (handoverState(note) !== "open") return false;
  if (viewerId && note.author_id === viewerId) return false;
  if (!lastSeenAt) return true;
  return note.created_at > lastSeenAt;
}

export function countNewSince(
  notes: Pick<
    HandoverNote,
    "author_id" | "created_at" | "done_at" | "archived_at"
  >[],
  lastSeenAt: string | null,
  viewerId: string | null
) {
  return notes.filter((n) => isNewSince(n, lastSeenAt, viewerId)).length;
}

/** No stored choice: the card starts open when there is something to read. */
export function defaultCollapsed(
  stored: boolean | null | undefined,
  openCount: number
) {
  if (typeof stored === "boolean") return stored;
  return openCount === 0;
}

export function handoverReadId(projectId: string, userId: string) {
  return `${projectId}:${userId}`;
}

/** Deep links (`?highlight=handover-<id>`) open the card on that note. */
export const HANDOVER_HIGHLIGHT_PREFIX = "handover-";

export function handoverHighlightId(noteId: string) {
  return `${HANDOVER_HIGHLIGHT_PREFIX}${noteId}`;
}
