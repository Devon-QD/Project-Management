"use client";

import { NotebookPen } from "lucide-react";

import { useNotesDock } from "@/modules/notes/notes-dock-context";
import styles from "@/modules/notes/notes.module.css";

export type TaskNoteLink = { noteId: string; noteTitle: string };

/**
 * On a task that came from a meeting note (Convert to task, 1.14.0): opens
 * the note in the notes pane. Without the pane (or in a new tab) the link
 * opens the Tasks page with ?note=, which opens the pane there.
 */
export function FromNoteChip({ projectId, link }: { projectId: string; link: TaskNoteLink }) {
  const dock = useNotesDock();
  return (
    <a
      href={`/projects/${projectId}/tasks?note=${link.noteId}`}
      className={styles.fromNote}
      title={`From meeting notes: ${link.noteTitle}`}
      data-testid="task-from-note"
      onClick={(e) => {
        if (!dock?.available || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        dock.openNotes(link.noteId);
      }}
    >
      <NotebookPen className="size-3" aria-hidden />
      <span className="max-w-40 truncate">{link.noteTitle}</span>
    </a>
  );
}
