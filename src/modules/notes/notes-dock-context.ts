"use client";

import { createContext, useContext } from "react";

import type { PreviewFile } from "@/lib/files/preview-kind";

export type NotesDockApi = {
  /** True on the views that offer the pane (Schedule, Tasks, Documents). */
  available: boolean;
  /** Open the pane on the notes list, or on one note. */
  openNotes: (noteId?: string | null) => void;
  /** Open the pane on a file preview (PDF or image). */
  openPreview: (file: PreviewFile) => void;
  close: () => void;
};

export const NotesDockContext = createContext<NotesDockApi | null>(null);

/** Null outside a project workspace (or where notes are not offered). */
export function useNotesDock(): NotesDockApi | null {
  return useContext(NotesDockContext);
}
