/**
 * Handover notes and who has read them (1.13.0). Notes live in
 * project_handover_notes (audited, live topic "project"); the per-person
 * card state lives in project_handover_reads (not audited).
 */
import { persistentArray, touch } from "@/lib/persistence/state";
import {
  handoverReadId,
  handoverState,
  sortHandoverNotes,
  type HandoverChange,
  type HandoverNote,
  type HandoverRead,
} from "@/modules/handover/model";

export type { HandoverNote, HandoverRead } from "@/modules/handover/model";

function handoverMemory() {
  return {
    notes: persistentArray<HandoverNote>("project_handover_notes", () => []),
    reads: persistentArray<HandoverRead>("project_handover_reads", () => []),
  };
}

function nowIso() {
  return new Date().toISOString();
}

/** Rows from SQL may hold undefined for never-set columns: read them as null. */
function readNote(n: HandoverNote): HandoverNote {
  return {
    ...n,
    task_id: n.task_id ?? null,
    done_at: n.done_at ?? null,
    done_by: n.done_by ?? null,
    done_by_name: n.done_by_name ?? null,
    archived_at: n.archived_at ?? null,
    archived_by: n.archived_by ?? null,
    archived_by_name: n.archived_by_name ?? null,
  };
}

export function createHandoverNote(input: {
  org_id: string;
  project_id: string;
  body: string;
  task_id?: string | null;
  author: { id: string; name: string };
  /** Restores keep the original times; new notes use now. */
  created_at?: string;
  done?: { at: string; by: string | null; name: string } | null;
  archived?: { at: string; by: string | null; name: string } | null;
}): HandoverNote {
  const at = input.created_at ?? nowIso();
  const row: HandoverNote = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    body: input.body,
    task_id: input.task_id ?? null,
    author_id: input.author.id,
    author_name: input.author.name,
    created_at: at,
    updated_at: input.archived?.at ?? input.done?.at ?? at,
    done_at: input.done?.at ?? null,
    done_by: input.done ? input.done.by : null,
    done_by_name: input.done?.name ?? null,
    archived_at: input.archived?.at ?? null,
    archived_by: input.archived ? input.archived.by : null,
    archived_by_name: input.archived?.name ?? null,
  };
  handoverMemory().notes.push(row);
  touch("project_handover_notes");
  return readNote(row);
}

export function getHandoverNote(id: string): HandoverNote | null {
  const row = handoverMemory().notes.find((n) => n.id === id);
  return row ? readNote(row) : null;
}

/** Every note on the project, in card order (open, done, archived). */
export function listProjectHandoverNotes(projectId: string): HandoverNote[] {
  return sortHandoverNotes(
    handoverMemory()
      .notes.filter((n) => n.project_id === projectId)
      .map(readNote)
  );
}

/**
 * Mark done / reopen / archive / restore. Returns the note before and after
 * and whether anything changed (marking a done note done again is a no-op).
 * The caller checks the change is allowed from the note's state.
 */
export function changeHandoverNote(
  id: string,
  change: HandoverChange,
  actor: { id: string; name: string },
  at: string = nowIso()
): { before: HandoverNote; note: HandoverNote; changed: boolean } | null {
  const row = handoverMemory().notes.find((n) => n.id === id);
  if (!row) return null;
  const before = readNote(row);
  const state = handoverState(before);
  let changed = false;
  if (change === "done" && state === "open") {
    row.done_at = at;
    row.done_by = actor.id;
    row.done_by_name = actor.name;
    changed = true;
  } else if (change === "reopen" && state === "done") {
    row.done_at = null;
    row.done_by = null;
    row.done_by_name = null;
    changed = true;
  } else if (change === "archive" && state !== "archived") {
    row.archived_at = at;
    row.archived_by = actor.id;
    row.archived_by_name = actor.name;
    changed = true;
  } else if (change === "restore" && state === "archived") {
    row.archived_at = null;
    row.archived_by = null;
    row.archived_by_name = null;
    changed = true;
  }
  if (changed) {
    row.updated_at = at;
    touch("project_handover_notes");
  }
  return { before, note: readNote(row), changed };
}

/**
 * Restoring a backup into the same project replaces its tasks with copies:
 * notes linked to an old task follow it to its copy (old id → new id).
 */
export function relinkHandoverTasks(
  projectId: string,
  idMap: ReadonlyMap<string, string>
) {
  let n = 0;
  for (const row of handoverMemory().notes) {
    if (row.project_id !== projectId || !row.task_id) continue;
    const next = idMap.get(row.task_id);
    if (next && next !== row.task_id) {
      row.task_id = next;
      row.updated_at = nowIso();
      n += 1;
    }
  }
  if (n) touch("project_handover_notes");
  return n;
}

export function getHandoverRead(
  projectId: string,
  userId: string
): HandoverRead | null {
  const id = handoverReadId(projectId, userId);
  const row = handoverMemory().reads.find((r) => r.id === id);
  if (!row) return null;
  return {
    ...row,
    collapsed: typeof row.collapsed === "boolean" ? row.collapsed : null,
    last_seen_at: row.last_seen_at ?? null,
  };
}

function upsertRead(
  input: { org_id: string; project_id: string; user_id: string },
  patch: Partial<Pick<HandoverRead, "collapsed" | "last_seen_at">>
): { read: HandoverRead; changed: boolean } {
  const mem = handoverMemory();
  const id = handoverReadId(input.project_id, input.user_id);
  let row = mem.reads.find((r) => r.id === id);
  const at = nowIso();
  if (!row) {
    row = {
      id,
      org_id: input.org_id,
      project_id: input.project_id,
      user_id: input.user_id,
      collapsed: null,
      last_seen_at: null,
      updated_at: at,
    };
    mem.reads.push(row);
  }
  let changed = false;
  if (patch.collapsed !== undefined && row.collapsed !== patch.collapsed) {
    row.collapsed = patch.collapsed;
    changed = true;
  }
  if (
    patch.last_seen_at !== undefined &&
    patch.last_seen_at !== null &&
    (!row.last_seen_at || patch.last_seen_at > row.last_seen_at)
  ) {
    row.last_seen_at = patch.last_seen_at;
    changed = true;
  }
  if (changed) {
    row.updated_at = at;
    touch("project_handover_reads");
  }
  return { read: getHandoverRead(input.project_id, input.user_id)!, changed };
}

export function setHandoverCollapsed(
  input: { org_id: string; project_id: string; user_id: string },
  collapsed: boolean
) {
  return upsertRead(input, { collapsed });
}

/** Seen up to `at` (never moves backwards). */
export function markHandoverSeen(
  input: { org_id: string; project_id: string; user_id: string },
  at: string = nowIso()
) {
  return upsertRead(input, { last_seen_at: at });
}
