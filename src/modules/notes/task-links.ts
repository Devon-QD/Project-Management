import { getMeetingNote, listProjectNoteTaskLinks } from "@/modules/notes/store";
import type { TaskNoteLink } from "@/modules/notes/from-note-chip";

/** Task id → the (live) meeting note it was converted from (1.14.0). */
export function taskNoteLinks(projectId: string): Record<string, TaskNoteLink> {
  const out: Record<string, TaskNoteLink> = {};
  const latest = new Map<string, string>();
  for (const l of listProjectNoteTaskLinks(projectId)) {
    const note = getMeetingNote(l.note_id);
    if (!note) continue;
    const prev = latest.get(l.task_id);
    if (prev && prev > l.created_at) continue;
    latest.set(l.task_id, l.created_at);
    out[l.task_id] = { noteId: note.id, noteTitle: note.title };
  }
  return out;
}
