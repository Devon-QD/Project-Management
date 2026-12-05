"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  Link2,
  NotebookPen,
  Plus,
  Undo2,
} from "lucide-react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { cn } from "@/lib/utils";
import {
  addHandoverNoteAction,
  changeHandoverNoteAction,
  markHandoverSeenAction,
  setHandoverCollapsedAction,
  type HandoverTaskOption,
} from "@/modules/handover/actions";
import {
  HANDOVER_BODY_MAX,
  HANDOVER_DONE_SHOWN,
  HANDOVER_HIGHLIGHT_PREFIX,
  allowedChanges,
  handoverHighlightId,
  isNewSince,
  type HandoverChange,
  type HandoverNoteView,
  type HandoverSnapshot,
} from "@/modules/handover/model";
import { HandoverTaskPicker } from "@/modules/handover/task-picker";

/** Wait this long with the notes on screen before counting them as seen. */
const SEEN_AFTER_MS = 1200;

const CHANGE_BUTTON: Record<
  HandoverChange,
  { label: string; icon: typeof Check; testId: string }
> = {
  done: { label: "Done", icon: Check, testId: "handover-done" },
  reopen: { label: "Reopen", icon: Undo2, testId: "handover-reopen" },
  archive: { label: "Archive", icon: Archive, testId: "handover-archive" },
  restore: {
    label: "Restore",
    icon: ArchiveRestore,
    testId: "handover-restore",
  },
};

function latestCreated(notes: HandoverNoteView[]) {
  return notes.reduce<string | null>(
    (m, n) => (!m || n.created_at > m ? n.created_at : m),
    null
  );
}

/**
 * Handover notes (1.13.0): a soft-tinted card at the top of every project
 * tab. PMs leave context for whoever comes in next; people who can edit
 * the schedule or project add notes, mark them done or archive them.
 * Collapsed or open is remembered per person; a dot marks notes that are
 * new since they last looked.
 */
export function HandoverCard({ snapshot }: { snapshot: HandoverSnapshot }) {
  const { projectId, canWrite } = snapshot;
  const { byId, viewerId } = useMentionDirectory();
  const [notes, setNotes] = useState(snapshot.notes);
  const [collapsed, setCollapsed] = useState(snapshot.collapsed);
  /** Notes after this were new when this visit started (kept for the visit). */
  const [baseline, setBaseline] = useState(snapshot.lastSeenAt);
  /** What the server last recorded as seen. */
  const [serverSeen, setServerSeen] = useState(snapshot.lastSeenAt);
  const [composing, setComposing] = useState(false);
  const [body, setBody] = useState("");
  const [task, setTask] = useState<HandoverTaskOption | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busyNote, setBusyNote] = useState<string | null>(null);
  const bodyId = useId();
  const composerRef = useRef<HTMLDivElement>(null);
  /** One post at a time, even before the transition reports pending. */
  const posting = useRef(false);

  // A live refresh re-renders the layout: take the server's notes.
  useEffect(() => {
    setNotes(snapshot.notes);
  }, [snapshot.notes]);

  // A deep link to a note (mentions, inbox) opens the card on it.
  const highlight = useSearchParams().get("highlight");
  useEffect(() => {
    if (highlight?.startsWith(HANDOVER_HIGHLIGHT_PREFIX)) {
      setCollapsed(false);
      if (
        highlight.slice(HANDOVER_HIGHLIGHT_PREFIX.length) &&
        notes.some(
          (n) =>
            handoverHighlightId(n.id) === highlight && n.state === "archived"
        )
      ) {
        setShowArchived(true);
      }
    }
    // Only when the link changes, not on every refresh of the notes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight]);

  const nameOf = useCallback(
    (id: string) => byId.get(id)?.name ?? null,
    [byId]
  );

  const open = notes.filter((n) => n.state === "open");
  const done = notes.filter((n) => n.state === "done");
  const archived = notes.filter((n) => n.state === "archived");
  const newIds = useMemo(
    () =>
      new Set(
        notes.filter((n) => isNewSince(n, baseline, viewerId)).map((n) => n.id)
      ),
    [notes, baseline, viewerId]
  );
  const newCount = newIds.size;

  // With the notes on screen for a moment, tell the server they were seen
  // (the dots stay for this visit so you can tell which ones were new).
  const latest = latestCreated(notes);
  useEffect(() => {
    if (collapsed || !latest) return;
    if (serverSeen && latest <= serverSeen) return;
    const timer = setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      markHandoverSeenAction(projectId)
        .then((res) => {
          if (res.ok) setServerSeen(res.lastSeenAt);
        })
        .catch(() => {});
    }, SEEN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [collapsed, latest, serverSeen, projectId]);

  const persistCollapsed = (next: boolean) => {
    setHandoverCollapsedAction({ projectId, collapsed: next })
      .then((res) => {
        if (res.ok && res.lastSeenAt) setServerSeen(res.lastSeenAt);
      })
      .catch(() => {});
  };

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    // Shutting the card after reading it: nothing on it is new any more.
    if (next && latest) setBaseline((b) => (!b || latest > b ? latest : b));
    if (next) setComposing(false);
    persistCollapsed(next);
  };

  const startNote = () => {
    if (collapsed) {
      setCollapsed(false);
      persistCollapsed(false);
    }
    setComposing(true);
    setError(null);
    requestAnimationFrame(() =>
      composerRef.current?.querySelector("textarea")?.focus()
    );
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!body.trim() || pending || posting.current) return;
    posting.current = true;
    setError(null);
    startTransition(async () => {
      const res = await addHandoverNoteAction({
        projectId,
        body,
        taskId: task?.id ?? null,
      })
        .catch(() => ({
          ok: false as const,
          message: "Could not save the note. Try again.",
        }))
        .finally(() => {
          posting.current = false;
        });
      if (res.ok) {
        setNotes(res.snapshot.notes);
        setBody("");
        setTask(null);
        setComposing(false);
      } else {
        setError(res.message);
      }
    });
  };

  // Ctrl+Enter posts (the mention box submits the form itself).
  const onComposerKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && !body.trim()) setComposing(false);
  };

  const change = (noteId: string, what: HandoverChange) => {
    setError(null);
    setBusyNote(noteId);
    startTransition(async () => {
      const res = await changeHandoverNoteAction({
        noteId,
        change: what,
      }).catch(() => ({
        ok: false as const,
        message: "Could not update the note. Try again.",
      }));
      setBusyNote(null);
      if (res.ok) setNotes(res.snapshot.notes);
      else setError(res.message);
    });
  };

  const newest = open[0] ?? null;
  const shownDone = showAllDone ? done : done.slice(0, HANDOVER_DONE_SHOWN);

  const renderNote = (n: HandoverNoteView) => {
    const isNew = newIds.has(n.id);
    const author = byId.get(n.author_id)?.name ?? n.author_name;
    const resolved =
      n.state === "done"
        ? {
            verb: "Done",
            by: n.done_by
              ? (byId.get(n.done_by)?.name ?? n.done_by_name)
              : n.done_by_name,
            at: n.done_at,
          }
        : n.state === "archived"
          ? {
              verb: "Archived",
              by: n.archived_by
                ? (byId.get(n.archived_by)?.name ?? n.archived_by_name)
                : n.archived_by_name,
              at: n.archived_at,
            }
          : null;
    return (
      <li
        key={n.id}
        id={handoverHighlightId(n.id)}
        data-testid="handover-note"
        data-state={n.state}
        data-new={isNew ? "true" : undefined}
        className="pm-activity-enter flex items-start gap-2 rounded-md py-1.5"
      >
        <span
          aria-hidden={!isNew}
          aria-label={isNew ? "New since your last visit" : undefined}
          role={isNew ? "img" : undefined}
          data-testid={isNew ? "handover-note-new" : undefined}
          className={cn(
            "mt-[7px] size-2 shrink-0 rounded-full",
            isNew ? "pm-handover-new-dot" : "bg-transparent"
          )}
        />
        <div className="min-w-0 flex-1">
          <MentionText
            text={n.body}
            className={cn(
              "block text-sm",
              n.state !== "open" && "text-muted-foreground"
            )}
          />
          <p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
            <span className="text-foreground/80 font-medium">{author}</span>
            <span aria-hidden>·</span>
            <time dateTime={n.created_at}>
              {formatDate(n.created_at, { withTime: true })}
            </time>
            {n.task_id && n.task_title ? (
              <>
                <span aria-hidden>·</span>
                <Link
                  href={`/projects/${projectId}/tasks?task=${n.task_id}`}
                  data-testid="handover-note-task"
                  className="text-foreground/80 hover:text-foreground inline-flex min-w-0 items-center gap-1 underline-offset-2 hover:underline"
                >
                  <Link2 aria-hidden className="size-3 shrink-0" />
                  <span className="max-w-[16rem] truncate">{n.task_title}</span>
                </Link>
              </>
            ) : n.task_id ? (
              <>
                <span aria-hidden>·</span>
                <span className="italic">task removed</span>
              </>
            ) : null}
            {resolved ? (
              <>
                <span aria-hidden>·</span>
                <span>
                  {resolved.verb}
                  {resolved.by ? ` by ${resolved.by}` : ""}
                  {resolved.at
                    ? `, ${formatDate(resolved.at, { withTime: true })}`
                    : ""}
                </span>
              </>
            ) : null}
          </p>
        </div>
        {canWrite ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {allowedChanges(n.state).map((c) => {
              const b = CHANGE_BUTTON[c];
              const Icon = b.icon;
              return (
                <Button
                  key={c}
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={pending && busyNote === n.id}
                  onClick={() => change(n.id, c)}
                  data-testid={b.testId}
                  aria-label={`${b.label}: ${mentionsToPlain(n.body, nameOf).slice(0, 60)}`}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Icon aria-hidden />
                  <span className="hidden sm:inline">{b.label}</span>
                </Button>
              );
            })}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <section
      data-testid="handover-card"
      data-collapsed={collapsed ? "true" : "false"}
      aria-label="Handover notes"
      className="pm-handover rounded-[10px]"
    >
      <div className="flex items-center gap-1 py-1 pr-1.5 pl-1">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          data-testid="handover-toggle"
          className="focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-3"
        >
          <NotebookPen
            aria-hidden
            className="size-4 shrink-0 text-[color-mix(in_srgb,var(--status-at-risk)_70%,var(--text-primary))]"
          />
          <span className="shrink-0 text-sm font-semibold">Handover</span>
          <span className="text-muted-foreground shrink-0 text-xs">
            {open.length ? `${open.length} open` : "No open notes"}
          </span>
          {newCount ? (
            <span
              data-testid="handover-new"
              className="text-foreground inline-flex shrink-0 items-center gap-1.5 text-xs font-medium"
            >
              <span
                aria-hidden
                className="pm-handover-new-dot size-2 rounded-full"
              />
              {newCount} new
              <span className="sr-only"> since your last visit</span>
            </span>
          ) : null}
          {collapsed && newest ? (
            <span className="text-muted-foreground hidden min-w-0 truncate text-xs md:block">
              {mentionsToPlain(newest.body, nameOf)}
            </span>
          ) : null}
          <ChevronDown
            aria-hidden
            className="pm-handover-chevron text-muted-foreground ml-auto size-4 shrink-0"
          />
          <span className="sr-only">
            {collapsed ? "Show notes" : "Hide notes"}
          </span>
        </button>
        {canWrite ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={startNote}
            data-testid="handover-add"
            className="shrink-0"
          >
            <Plus aria-hidden />
            <span className="hidden sm:inline">Add note</span>
            <span className="sr-only sm:hidden">Add handover note</span>
          </Button>
        ) : null}
      </div>

      <div
        id={bodyId}
        className="pm-handover-body"
        inert={collapsed}
        aria-hidden={collapsed}
        data-testid="handover-body"
      >
        <div>
          <div className="space-y-2 px-3 pb-3">
            {open.length ? (
              <ul
                aria-label="Open notes"
                className="divide-border-subtle divide-y"
              >
                {open.map(renderNote)}
              </ul>
            ) : !composing ? (
              <p className="text-muted-foreground py-1 pl-4 text-sm">
                Nothing open.{" "}
                {canWrite
                  ? "Leave a note for whoever picks this project up next."
                  : ""}
              </p>
            ) : null}

            {composing && canWrite ? (
              <div ref={composerRef} onKeyDown={onComposerKey}>
                <form
                  onSubmit={submit}
                  data-testid="handover-form"
                  className="bg-background/60 space-y-2 rounded-md border p-2"
                >
                  <MentionTextarea
                    name="body"
                    value={body}
                    onValueChange={setBody}
                    projectId={projectId}
                    rows={2}
                    maxLength={HANDOVER_BODY_MAX}
                    aria-label="Handover note"
                    className="bg-background"
                    placeholder="e.g. Hold the slab pour until the vendor confirms receipt. Type @ to mention someone."
                    required
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <HandoverTaskPicker
                      projectId={projectId}
                      value={task}
                      onChange={setTask}
                      disabled={pending}
                    />
                    <div className="ml-auto flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setComposing(false);
                          setError(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={pending || !body.trim()}
                        data-testid="handover-submit"
                      >
                        Add note
                      </Button>
                    </div>
                  </div>
                </form>
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="text-destructive text-xs">
                {error}
              </p>
            ) : null}

            {done.length ? (
              <div>
                <p className="text-muted-foreground pl-4 text-xs font-medium">
                  Done
                </p>
                <ul
                  aria-label="Done notes"
                  className="divide-border-subtle divide-y"
                >
                  {shownDone.map(renderNote)}
                </ul>
                {done.length > HANDOVER_DONE_SHOWN ? (
                  <button
                    type="button"
                    onClick={() => setShowAllDone((v) => !v)}
                    className="text-muted-foreground hover:text-foreground pl-4 text-xs font-medium"
                  >
                    {showAllDone
                      ? "Show fewer"
                      : `Show all ${done.length} done`}
                  </button>
                ) : null}
              </div>
            ) : null}

            {archived.length ? (
              <div>
                <button
                  type="button"
                  onClick={() => setShowArchived((v) => !v)}
                  aria-expanded={showArchived}
                  data-testid="handover-archived-toggle"
                  className="text-muted-foreground hover:text-foreground pl-4 text-xs font-medium"
                >
                  {showArchived
                    ? "Hide archived"
                    : `Archived (${archived.length})`}
                </button>
                {showArchived ? (
                  <ul
                    aria-label="Archived notes"
                    className="divide-border-subtle divide-y"
                  >
                    {archived.map(renderNote)}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
