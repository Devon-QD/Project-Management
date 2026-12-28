"use client";

import { ArrowLeft, ListChecks, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ConflictDialog } from "@/components/live/conflict-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDayMonth } from "@/lib/format";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";
import {
  insertTaskMarker,
  parseActionItem,
  selectionLine,
  splitNoteLines,
  taskMarker,
} from "@/modules/notes/action-items";
import {
  convertNoteLinesAction,
  deleteMeetingNoteAction,
  restoreMeetingNoteAction,
  saveMeetingNoteAction,
  type NoteTaskChip,
  type NotesPayload,
} from "@/modules/notes/actions";
import { missingLines } from "@/modules/notes/dock-layout";
import { NotePreview } from "@/modules/notes/note-preview";
import styles from "@/modules/notes/notes.module.css";
import type { MeetingNote } from "@/modules/notes/store";

type Draft = Pick<MeetingNote, "title" | "meeting_date" | "attendee_ids" | "body">;
type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";
type View = "write" | "both" | "read";

/** Wait this long after the last keystroke, but never longer than MAX_WAIT. */
const IDLE_MS = 1000;
const MAX_WAIT_MS = 8000;

function draftOf(n: MeetingNote): Draft {
  return {
    title: n.title,
    meeting_date: n.meeting_date,
    attendee_ids: [...n.attendee_ids],
    body: n.body,
  };
}

function changedFields(d: Draft, base: MeetingNote) {
  const patch: Partial<Draft> = {};
  if (d.title !== base.title) patch.title = d.title;
  if (d.meeting_date !== base.meeting_date) patch.meeting_date = d.meeting_date;
  if (d.attendee_ids.join(",") !== base.attendee_ids.join(",")) patch.attendee_ids = d.attendee_ids;
  if (d.body !== base.body) patch.body = d.body;
  return patch;
}

function sameDraft(a: Draft, b: Draft) {
  return (
    a.title === b.title &&
    a.meeting_date === b.meeting_date &&
    a.body === b.body &&
    a.attendee_ids.join(",") === b.attendee_ids.join(",")
  );
}

type Pending = {
  items: { line: number; text: string; selection: string | null }[];
};

export function NoteEditor({
  projectId,
  note: serverNote,
  data,
  deleted,
  compact,
  onBack,
  onSaved,
  onConverted,
  onDeleted,
}: {
  projectId: string;
  /** The newest copy the pane has from the server. */
  note: MeetingNote;
  data: NotesPayload;
  /** Someone deleted it while it was open. */
  deleted: boolean;
  /** Narrow pane: one column at a time. */
  compact: boolean;
  onBack: () => void;
  onSaved: (note: MeetingNote) => void;
  onConverted: (chips: NoteTaskChip[]) => void;
  onDeleted: (noteId: string) => void;
}) {
  const { members, can, today } = data;
  const editable = can.edit && !deleted;
  const [base, setBase] = useState<MeetingNote>(serverNote);
  const [draft, setDraft] = useState<Draft>(() => draftOf(serverNote));
  const [state, setState] = useState<SaveState>("saved");
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ theirs: MeetingNote; message: string } | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [recovered, setRecovered] = useState<string | null>(null);
  const [view, setView] = useState<View>(compact ? "write" : "both");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [textSel, setTextSel] = useState<{ start: number; end: number } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [converting, setConverting] = useState(false);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [savedAt, setSavedAt] = useState<string | null>(serverNote.updated_at);

  const baseRef = useRef(base);
  baseRef.current = base;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const stateRef = useRef(state);
  stateRef.current = state;
  const savingRef = useRef(false);
  const againRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const firstDirtyRef = useRef<number | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const dirty = !sameDraft(draft, draftOf(base));

  const save = useCallback(async (): Promise<void> => {
    if (!editable) return;
    if (stateRef.current === "conflict") return;
    if (savingRef.current) {
      againRef.current = true;
      return;
    }
    const sent = draftRef.current;
    const patch = changedFields(sent, baseRef.current);
    if (!Object.keys(patch).length) {
      setState("saved");
      return;
    }
    savingRef.current = true;
    firstDirtyRef.current = null;
    setState("saving");
    let res: Awaited<ReturnType<typeof saveMeetingNoteAction>>;
    try {
      res = await saveMeetingNoteAction({
        noteId: baseRef.current.id,
        version: baseRef.current.version,
        ...patch,
      });
    } catch {
      savingRef.current = false;
      setState("error");
      setMessage("Not saved: the connection dropped. It will try again as you type.");
      return;
    }
    savingRef.current = false;
    if (res.ok) {
      baseRef.current = res.note;
      setBase(res.note);
      setSavedAt(res.note.updated_at);
      setMessage(null);
      onSavedRef.current(res.note);
      const more = !sameDraft(draftRef.current, draftOf(res.note));
      setState(more ? "dirty" : "saved");
      if (more || againRef.current) {
        againRef.current = false;
        void save();
      }
      return;
    }
    againRef.current = false;
    if (res.error === "conflict") {
      setConflict({ theirs: res.note, message: res.message });
      setConflictOpen(true);
      setState("conflict");
      return;
    }
    setState("error");
    setMessage(res.message);
  }, [editable]);

  // Autosave: shortly after typing stops, and at least every few seconds.
  useEffect(() => {
    if (!dirty || !editable || state === "conflict") return;
    if (state === "saved") setState("dirty");
    const now = Date.now();
    firstDirtyRef.current ??= now;
    const waited = now - firstDirtyRef.current;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => void save(),
      Math.max(0, Math.min(IDLE_MS, MAX_WAIT_MS - waited))
    );
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [draft, dirty, editable, state, save]);

  // Leaving the note (back, close, another view) saves what is left.
  useEffect(
    () => () => {
      if (!sameDraft(draftRef.current, draftOf(baseRef.current))) void save();
    },
    [save]
  );

  // Closing the tab with unsaved words asks first.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (savingRef.current || !sameDraft(draftRef.current, draftOf(baseRef.current))) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Someone else saved: take their version when nothing here is unsaved.
  useEffect(() => {
    if (serverNote.version <= baseRef.current.version) return;
    if (savingRef.current) return;
    if (sameDraft(draftRef.current, draftOf(baseRef.current))) {
      baseRef.current = serverNote;
      setBase(serverNote);
      setDraft(draftOf(serverNote));
      setSavedAt(serverNote.updated_at);
    }
  }, [serverNote]);

  function reloadTheirs() {
    if (!conflict) return;
    const mine = draftRef.current.body;
    if (missingLines(mine, conflict.theirs.body).length) setRecovered(mine);
    baseRef.current = conflict.theirs;
    setBase(conflict.theirs);
    setDraft(draftOf(conflict.theirs));
    setConflict(null);
    setState("saved");
    setMessage(null);
    onSaved(conflict.theirs);
  }

  function keepMine() {
    if (!conflict) return;
    // Save over their version on purpose: rebase onto it, then save.
    baseRef.current = conflict.theirs;
    setBase(conflict.theirs);
    setConflict(null);
    stateRef.current = "dirty";
    setState("dirty");
    void save();
  }

  const chips = useMemo(
    () => new Map(data.links.map((l) => [l.task_id, l] as const)),
    [data.links]
  );

  const lines = useMemo(() => splitNoteLines(draft.body), [draft.body]);
  const selectable = editable && can.createTasks;
  // Ticks that no longer point at an open action item are dropped.
  const liveSelected = useMemo(() => {
    const out = new Set<number>();
    for (const i of selected) {
      const l = lines[i];
      if (l && /^\s*(?:[-*+]|\d+[.)])\s+\[ \]/.test(l) && !/\/tasks\?task=/.test(l)) out.add(i);
    }
    return out;
  }, [selected, lines]);

  const hasTextSel = Boolean(textSel && textSel.end > textSel.start);

  function startConvert() {
    let items: Pending["items"];
    if (liveSelected.size) {
      items = [...liveSelected]
        .sort((a, b) => a - b)
        .map((line) => ({ line, text: lines[line]!, selection: null }));
    } else if (textSel && hasTextSel) {
      const s = selectionLine(draft.body, textSel.start, textSel.end);
      if (!s.selected) return;
      items = [{ line: s.index, text: s.lineText, selection: s.selected }];
    } else return;
    setPending({ items });
  }

  async function confirmConvert() {
    if (!pending) return;
    setConverting(true);
    let res: Awaited<ReturnType<typeof convertNoteLinesAction>>;
    try {
      res = await convertNoteLinesAction({ noteId: base.id, items: pending.items });
    } catch {
      setConverting(false);
      toast.error("Could not create the tasks. Check your connection and try again.");
      return;
    }
    setConverting(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    // Each converted line gets a link to its task (then autosaves).
    let body = draftRef.current.body;
    for (const c of res.converted) {
      const marker = taskMarker(projectId, c.chip.task_id);
      if (body.includes(marker)) continue;
      body = insertTaskMarker(body, c.line, c.text, marker).body;
    }
    setDraft((d) => ({ ...d, body }));
    setFresh((f) => new Set([...f, ...res.converted.map((c) => c.chip.task_id)]));
    onConverted(res.converted.map((c) => c.chip));
    setSelected(new Set());
    setPending(null);
    const n = res.converted.length;
    if (n) {
      toast.success(n === 1 ? `Task created: ${res.converted[0]!.chip.task?.title ?? ""}` : `${n} tasks created`, {
        description: res.converted.flatMap((c) => c.warnings).join(" ") || undefined,
      });
    }
    for (const f of res.failed) toast.error(f.message);
  }

  async function removeNote() {
    if (!window.confirm(`Delete “${base.title}”? Tasks made from it stay.`)) return;
    const res = await deleteMeetingNoteAction({ noteId: base.id, version: base.version });
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    onDeleted(base.id);
    toast("Note deleted", {
      action: {
        label: "Undo",
        onClick: () => {
          void restoreMeetingNoteAction({ noteId: base.id }).then((r) => {
            if (r.ok) onSaved(r.note);
            else toast.error(r.error);
          });
        },
      },
    });
  }

  const attendees = draft.attendee_ids.map(
    (id) => members.find((m) => m.id === id) ?? { id, name: "Former member", email: null }
  );
  const addable = members.filter((m) => !draft.attendee_ids.includes(m.id));

  const statusText =
    state === "saving"
      ? "Saving…"
      : state === "dirty"
        ? "Unsaved changes"
        : state === "conflict"
          ? "Not saved: changed by someone else"
          : state === "error"
            ? (message ?? "Not saved")
            : savedAt
              ? `Saved ${new Date(savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
              : "Saved";

  const showWrite = editable && view !== "read";
  const showRead = !editable || view !== "write";
  const convertCount = liveSelected.size || (hasTextSel ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="note-editor" data-note-id={base.id}>
      <div className="space-y-2 border-b px-3 pt-2 pb-3">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onBack}
            aria-label="All notes"
            title="All notes"
          >
            <ArrowLeft />
          </Button>
          {editable ? (
            <input
              className={styles.titleInput}
              value={draft.title}
              maxLength={200}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              aria-label="Note title"
              data-testid="note-title"
            />
          ) : (
            <h2 className="min-w-0 flex-1 truncate px-1 text-base font-semibold">{draft.title}</h2>
          )}
          {can.delete && !deleted ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void removeNote()}
              aria-label="Delete note"
              title="Delete note"
            >
              <Trash2 />
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {editable ? (
            <Input
              type="date"
              value={draft.meeting_date}
              onChange={(e) => {
                const v = e.target.value;
                if (v) setDraft((d) => ({ ...d, meeting_date: v }));
              }}
              aria-label="Meeting date"
              className="h-7 w-auto text-xs md:text-xs"
            />
          ) : (
            <span className="text-muted-foreground">{formatDayMonth(draft.meeting_date)}</span>
          )}
          <span
            className={styles.status}
            data-state={state}
            role="status"
            aria-live="polite"
            data-testid="note-save-status"
          >
            <span className={styles.statusDot} aria-hidden />
            {statusText}
          </span>
          {state === "conflict" && conflict && !conflictOpen ? (
            <Button type="button" size="xs" variant="outline" onClick={() => setConflictOpen(true)}>
              Review
            </Button>
          ) : null}
          {state === "error" ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void save()}>
              Try again
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Attendees">
          <span className="text-muted-foreground text-xs">Attendees</span>
          {attendees.length ? (
            attendees.map((a) => (
              <span key={a.id} className={styles.chipPerson} data-testid="note-attendee">
                <span className="truncate">{a.name}</span>
                {editable ? (
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground rounded-full p-0.5"
                    aria-label={`Remove ${a.name}`}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        attendee_ids: d.attendee_ids.filter((x) => x !== a.id),
                      }))
                    }
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </span>
            ))
          ) : (
            <span className="text-muted-foreground text-xs italic">none yet</span>
          )}
          {editable && addable.length ? (
            <select
              className="border-input bg-field h-6 rounded-md border px-1.5 text-xs"
              value=""
              aria-label="Add attendee"
              onChange={(e) => {
                const id = e.target.value;
                if (id) setDraft((d) => ({ ...d, attendee_ids: [...d.attendee_ids, id] }));
              }}
            >
              <option value="">+ Add</option>
              {addable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </div>

      {deleted ? (
        <p className="bg-muted text-foreground mx-3 mt-3 rounded-md px-3 py-2 text-xs">
          Someone deleted this note. What you see is not saved; copy anything you need.
        </p>
      ) : null}

      {recovered !== null ? (
        <div className={cn(styles.recovery, "mx-3 mt-3 space-y-2 p-3 text-xs")} data-testid="note-recovery">
          <p className="font-medium">Your text from before you reloaded (not saved)</p>
          <pre className="max-h-32 overflow-auto font-mono text-xs whitespace-pre-wrap">{recovered}</pre>
          <div className="flex flex-wrap gap-2">
            {editable ? (
              <Button
                type="button"
                size="xs"
                onClick={() => {
                  const extra = missingLines(recovered, draftRef.current.body);
                  if (extra.length) {
                    setDraft((d) => ({
                      ...d,
                      body: `${d.body.replace(/\s+$/, "")}\n\n${extra.join("\n")}`,
                    }));
                  }
                  setRecovered(null);
                }}
              >
                Add my missing lines
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                void copyText(recovered).then((ok) =>
                  ok ? toast.success("Copied") : toast.error("Couldn't copy. Select the text and copy it yourself.")
                )
              }
            >
              Copy
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setRecovered(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      {editable ? (
        <div className="flex items-center gap-2 px-3 pt-2">
          <div role="tablist" aria-label="Editor layout" className={styles.tabs}>
            {(
              [
                ["write", "Write"],
                ...(compact ? [] : [["both", "Both"] as const]),
                ["read", "Preview"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v || (compact && v === "write" && view === "both")}
                className={styles.tab}
                onClick={() => setView(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-muted-foreground ml-auto hidden text-xs sm:inline">
            Markdown · <code>- [ ]</code> for action items
          </span>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {showWrite ? (
          <textarea
            ref={bodyRef}
            className={styles.body}
            value={draft.body}
            rows={compact || view === "write" ? 18 : 10}
            onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
            onSelect={(e) => {
              const t = e.currentTarget;
              setTextSel({ start: t.selectionStart, end: t.selectionEnd });
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                e.preventDefault();
                void save();
              }
            }}
            placeholder={"## Agenda\n- Pour sequence\n\n## Actions\n- [ ] Book the pump @Sam by Friday"}
            aria-label="Note text (Markdown)"
            spellCheck
            data-testid="note-body"
          />
        ) : null}
        {showRead ? (
          <NotePreview
            body={draft.body}
            projectId={projectId}
            members={members}
            chips={chips}
            fresh={fresh}
            selectable={selectable}
            selected={liveSelected}
            onToggle={(line) =>
              setSelected((s) => {
                const next = new Set(s);
                if (next.has(line)) next.delete(line);
                else next.add(line);
                return next;
              })
            }
          />
        ) : null}
      </div>

      {selectable ? (
        <div className={cn(styles.convertBar, "space-y-2 px-3 py-2")} data-testid="note-convert-bar">
          {pending ? (
            <div className="space-y-2" data-testid="note-convert-confirm">
              <p className="text-xs font-medium">
                {pending.items.length === 1 ? "Create this task?" : `Create ${pending.items.length} tasks?`}
              </p>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                {pending.items.map((it) => {
                  const p = parseActionItem(it.selection ?? it.text, {
                    members,
                    today,
                    context: it.selection ? it.text : undefined,
                  });
                  return (
                    <li key={`${it.line}-${it.selection ?? ""}`} className={cn(styles.convertItem, "text-xs")}>
                      <div className="font-medium">{p.title || "(no title)"}</div>
                      <div className="text-muted-foreground">
                        {p.assignee
                          ? can.assignTasks
                            ? `Assigned to ${p.assignee.name}`
                            : `${p.assignee.name} (you can't assign, so nobody)`
                          : "Nobody assigned"}
                        {" · "}
                        {p.due ? `due ${formatDayMonth(p.due)}` : "no due date"}
                      </div>
                      {p.ambiguous.length ? (
                        <div className="text-muted-foreground">
                          @{p.ambiguous.join(", @")} matches more than one person.
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void confirmConvert()}
                  disabled={converting}
                  data-testid="note-convert-confirm-button"
                >
                  {converting ? "Creating…" : pending.items.length === 1 ? "Create task" : `Create ${pending.items.length} tasks`}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setPending(null)} disabled={converting}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={convertCount ? "default" : "outline"}
                disabled={!convertCount}
                onClick={startConvert}
                data-testid="note-convert"
              >
                <ListChecks data-icon="inline-start" />
                {liveSelected.size > 1 ? `Convert ${liveSelected.size} to tasks` : "Convert to task"}
              </Button>
              <span className="text-muted-foreground text-xs leading-tight">
                {convertCount
                  ? liveSelected.size
                    ? "Ticked action items"
                    : "Selected text"
                  : "Tick action items in the preview, or select text"}
              </span>
            </div>
          )}
        </div>
      ) : null}

      <ConflictDialog
        open={conflictOpen}
        onOpenChange={(o) => setConflictOpen(o)}
        onReload={reloadTheirs}
        entityLabel={base.title}
        description={`${conflict?.message ?? ""} Reload shows their version and keeps your text beside it, so you can add back what you need.`}
      />
      {state === "conflict" && conflict && !conflictOpen ? (
        <div className="border-t px-3 py-2 text-xs">
          <Button type="button" size="xs" variant="outline" onClick={keepMine}>
            Save mine over theirs
          </Button>
        </div>
      ) : null}
    </div>
  );
}
