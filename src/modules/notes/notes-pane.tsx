"use client";

import { ExternalLink, NotebookPen, PanelRight, Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { subscribeLive } from "@/components/live/live-connection";
import { Button } from "@/components/ui/button";
import type { PreviewFile } from "@/lib/files/preview-kind";
import { formatDayMonth } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listActionLines } from "@/modules/notes/action-items";
import {
  createMeetingNoteAction,
  getMeetingNotesAction,
  type NoteTaskChip,
  type NotesPayload,
} from "@/modules/notes/actions";
import { FilePreview } from "@/modules/notes/file-preview";
import { noteExcerpt } from "@/modules/notes/markdown";
import { NoteEditor } from "@/modules/notes/note-editor";
import styles from "@/modules/notes/notes.module.css";
import type { MeetingNote } from "@/modules/notes/store";

export type PaneTab = "notes" | "preview";

/**
 * The notes pane: a list of the project's meeting notes, one note open in
 * the editor, or a file preview. Used docked, as a phone sheet, and in the
 * pop-out window. Other people's saves arrive over the live stream.
 */
export function NotesPane({
  projectId,
  variant,
  tab,
  onTab,
  preview,
  onClearPreview,
  focus,
  onOpenNote,
  onClose,
  onPopOut,
  onDock,
}: {
  projectId: string;
  variant: "dock" | "sheet" | "popout";
  tab: PaneTab;
  onTab: (tab: PaneTab) => void;
  preview: PreviewFile | null;
  onClearPreview: () => void;
  focus: { id: string | null; n: number } | null;
  onOpenNote?: (noteId: string | null) => void;
  onClose?: () => void;
  onPopOut?: (noteId: string | null) => void;
  onDock?: (noteId: string | null) => void;
}) {
  const [data, setData] = useState<NotesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noteId, setNoteId] = useState<string | null>(focus?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [narrow, setNarrow] = useState(variant === "sheet");
  const known = useRef(new Map<string, MeetingNote>());
  const rootRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await getMeetingNotesAction(projectId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      for (const n of res.data.notes) known.current.set(n.id, n);
      setData(res.data);
      setError(null);
    } catch {
      setError("Could not load the meeting notes. Check your connection, then try again.");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Notes saves (and task changes, for the chips) from anyone on the project.
  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = subscribeLive((msg) => {
      if (msg.type !== "change") return;
      const e = msg.event;
      if (e.topic !== "notes" && e.topic !== "schedule") return;
      if (e.projectId && e.projectId !== projectId) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), e.topic === "notes" ? 200 : 700);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [load, projectId]);

  // A note made a moment ago elsewhere (e.g. a recurring meeting's notes)
  // is not in the loaded list yet: load again before deciding it is gone.
  const [awaiting, setAwaiting] = useState<string | null>(null);
  useEffect(() => {
    if (!focus) return;
    setNoteId(focus.id);
    const id = focus.id;
    if (!id || known.current.has(id)) return;
    let live = true;
    setAwaiting(id);
    void load().finally(() => {
      if (live) setAwaiting((cur) => (cur === id ? null : cur));
    });
    return () => {
      live = false;
    };
  }, [focus, load]);

  useEffect(() => {
    onOpenNote?.(noteId);
  }, [noteId, onOpenNote]);

  // Narrow panes edit one column at a time.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      setNarrow(variant === "sheet" || (entry?.contentRect.width ?? 0) < 400);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [variant]);

  async function newNote() {
    setCreating(true);
    try {
      const res = await createMeetingNoteAction({ projectId });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      known.current.set(res.note.id, res.note);
      setData((d) => (d ? { ...d, notes: [res.note, ...d.notes] } : d));
      setNoteId(res.note.id);
    } catch {
      toast.error("Could not start a note. Check your connection, then try again.");
    } finally {
      setCreating(false);
    }
  }

  const onSaved = useCallback((note: MeetingNote) => {
    known.current.set(note.id, note);
    setData((d) => {
      if (!d) return d;
      const others = d.notes.filter((n) => n.id !== note.id);
      return { ...d, notes: note.deleted_at ? others : [note, ...others] };
    });
  }, []);

  const onConverted = useCallback((chips: NoteTaskChip[]) => {
    setData((d) => {
      if (!d) return d;
      const ids = new Set(chips.map((c) => c.link_id));
      return { ...d, links: [...d.links.filter((l) => !ids.has(l.link_id)), ...chips] };
    });
  }, []);

  const onDeleted = useCallback((id: string) => {
    setData((d) => (d ? { ...d, notes: d.notes.filter((n) => n.id !== id) } : d));
    setNoteId(null);
  }, []);

  const current = noteId ? (data?.notes.find((n) => n.id === noteId) ?? null) : null;
  const remembered = noteId ? (known.current.get(noteId) ?? null) : null;
  const editorNote = current ?? remembered;

  // A note id from a link that is not in this project (or is gone) → list.
  useEffect(() => {
    if (data && noteId && !editorNote && awaiting !== noteId) setNoteId(null);
  }, [data, noteId, editorNote, awaiting]);

  const showPreview = tab === "preview" && preview;

  return (
    <div
      ref={rootRef}
      className={cn("flex h-full min-h-0 flex-col", variant === "popout" && styles.popout)}
      data-testid="notes-pane"
    >
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <div role="tablist" aria-label="Notes pane" className={styles.tabs}>
          <button
            type="button"
            role="tab"
            aria-selected={!showPreview}
            className={styles.tab}
            onClick={() => onTab("notes")}
          >
            <NotebookPen className="size-3.5" aria-hidden />
            Notes
          </button>
          {preview ? (
            <button
              type="button"
              role="tab"
              aria-selected={Boolean(showPreview)}
              className={styles.tab}
              onClick={() => onTab("preview")}
              data-testid="notes-tab-preview"
            >
              Preview
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          {onPopOut ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onPopOut(noteId)}
              aria-label="Pop out into its own window"
              title="Pop out into its own window"
              data-testid="notes-pop-out"
            >
              <ExternalLink />
            </Button>
          ) : null}
          {onDock ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onDock(noteId)}
              aria-label="Put back beside the project"
              title="Put back beside the project"
            >
              <PanelRight />
            </Button>
          ) : null}
          {onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close notes"
              title="Close notes"
              data-testid="notes-close"
            >
              <X />
            </Button>
          ) : null}
        </div>
      </header>

      <div className="min-h-0 flex-1">
        {showPreview ? (
          <FilePreview file={preview} onClose={onClearPreview} />
        ) : error && !data ? (
          <div className="space-y-3 p-4 text-sm">
            <p className="text-muted-foreground">{error}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <div className="space-y-2 p-3" aria-busy="true" aria-label="Loading notes">
            {[0, 1, 2].map((i) => (
              <div key={i} className="bg-muted h-16 animate-pulse rounded-lg motion-reduce:animate-none" />
            ))}
          </div>
        ) : editorNote ? (
          <NoteEditor
            key={editorNote.id}
            projectId={projectId}
            note={editorNote}
            data={data}
            deleted={!current}
            compact={narrow}
            onBack={() => setNoteId(null)}
            onSaved={onSaved}
            onConverted={onConverted}
            onDeleted={onDeleted}
          />
        ) : (
          <NotesList data={data} creating={creating} onNew={() => void newNote()} onOpen={setNoteId} />
        )}
      </div>
    </div>
  );
}

function NotesList({
  data,
  creating,
  onNew,
  onOpen,
}: {
  data: NotesPayload;
  creating: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
}) {
  const names = new Map(data.members.map((m) => [m.id, m.name] as const));
  const linkCount = new Map<string, number>();
  for (const l of data.links) {
    if (!l.task || l.task.deleted) continue;
    linkCount.set(l.note_id, (linkCount.get(l.note_id) ?? 0) + 1);
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="notes-list">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <h2 className="text-sm font-semibold">Meeting notes</h2>
        {data.can.create ? (
          <Button type="button" size="sm" onClick={onNew} disabled={creating} data-testid="notes-new">
            <Plus data-icon="inline-start" />
            {creating ? "Starting…" : "New note"}
          </Button>
        ) : null}
      </div>
      {data.notes.length ? (
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
          {data.notes.map((n) => {
            const actions = listActionLines(n.body);
            const open = actions.filter((a) => !a.checked && !a.taskIds.length).length;
            const tasks = linkCount.get(n.id) ?? 0;
            const people = n.attendee_ids.map((id) => names.get(id)).filter(Boolean) as string[];
            const excerpt = noteExcerpt(n.body);
            return (
              <li key={n.id}>
                <button type="button" className={styles.noteCard} onClick={() => onOpen(n.id)} data-testid="notes-list-item">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">{n.title}</span>
                    <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
                      {formatDayMonth(n.meeting_date)}
                    </span>
                  </span>
                  {excerpt ? (
                    <span className="text-muted-foreground mt-0.5 line-clamp-2 block text-xs">{excerpt}</span>
                  ) : null}
                  <span className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-[11px]">
                    {people.length ? (
                      <span title={people.join(", ")}>
                        {people.length === 1 ? people[0] : `${people.length} attendees`}
                      </span>
                    ) : null}
                    {open ? <span>{open} open action{open === 1 ? "" : "s"}</span> : null}
                    {tasks ? <span>{tasks} task{tasks === 1 ? "" : "s"}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="text-muted-foreground m-auto max-w-xs space-y-2 px-4 pb-8 text-center text-sm">
          <NotebookPen className="mx-auto size-6 opacity-60" aria-hidden />
          <p>No meeting notes on this project yet.</p>
          {data.can.create ? (
            <p className="text-xs">
              Start one for today&apos;s meeting. Lines like <code>- [ ] Book the crane @Sam by Friday</code>{" "}
              turn into tasks.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
