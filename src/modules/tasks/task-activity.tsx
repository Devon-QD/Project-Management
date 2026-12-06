"use client";

import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import {
  CalendarClock,
  CircleDot,
  PencilLine,
  Pin,
  PinOff,
  Reply,
} from "lucide-react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatDate, formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InputRequestRow } from "@/modules/input-requests/request-ui";
import type { InputRequest } from "@/modules/input-requests/model";
import { STATUS_LABEL } from "@/modules/schedule/gantt-model";
import { addCommentAction } from "@/modules/tasks/actions";
import {
  postStatusPulseAction,
  setCommentPinnedAction,
} from "@/modules/tasks/activity-actions";
import {
  DATE_SOURCE_LABEL,
  PULSE_LABEL,
  PULSE_SUMMARY_MAX,
  TASK_PULSES,
  TIMELINE_FILTERS,
  buildTimeline,
  filterTimeline,
  keyDecisions,
  timelineCounts,
  type CommentThread,
  type PulseView,
  type TaskActivity,
  type TaskPulse,
  type TimelineFilter,
  type TimelineItem,
} from "@/modules/tasks/activity";
import type {
  Task,
  TaskComment,
  TaskStatusUpdate,
} from "@/modules/tasks/store";

type SaveFailure = { error?: string; message?: string; task?: Task };

function when(iso: string) {
  return formatDate(iso, { withTime: true });
}

function range(start: string | null, end: string | null) {
  return `${formatIsoDate(start)} → ${formatIsoDate(end)}`;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase();
}

function Avatar({ name, small }: { name: string; small?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "bg-accent-tint text-foreground inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        small ? "size-5 text-[9px]" : "size-6 text-[10px]"
      )}
    >
      {initials(name)}
    </span>
  );
}

function Meta({ who, at, extra }: { who?: string; at: string; extra?: string }) {
  return (
    <span className="text-muted-foreground">
      {who ? `${who} · ` : ""}
      <time dateTime={at}>{when(at)}</time>
      {extra ? ` · ${extra}` : ""}
    </span>
  );
}

// ---------------------------------------------------------------- pulse

/** On track / At risk / Blocked pill (1.9.0 status tokens). */
export function PulsePill({
  view,
  onClick,
  className,
}: {
  view: Pick<PulseView, "pulse" | "source" | "update">;
  onClick?: () => void;
  className?: string;
}) {
  const label = PULSE_LABEL[view.pulse];
  const title =
    view.source === "flag"
      ? "At risk: the task was flagged after its latest status pulse (for example a late delivery)."
      : view.update
        ? `${label} · ${view.update.author_name}: ${view.update.summary}`
        : label;
  const body = (
    <>
      <span aria-hidden className="pm-pulse-dot size-1.5 rounded-full" />
      {label}
      {view.source === "flag" ? <span className="font-normal opacity-80">· flagged</span> : null}
    </>
  );
  const cls = cn(
    "pm-pulse pm-pulse-enter inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-none font-semibold whitespace-nowrap",
    className
  );
  return onClick ? (
    <button
      type="button"
      data-testid="task-pulse-pill"
      data-pulse={view.pulse}
      title={title}
      aria-label={`Status pulse: ${label}. Post an update`}
      onClick={onClick}
      className={cn(cls, "hover:brightness-95 focus-visible:outline-2")}
    >
      {body}
    </button>
  ) : (
    <span data-pulse={view.pulse} title={title} className={cls}>
      {body}
    </span>
  );
}

/** Compact "how is it going": a pulse choice and a short summary. */
export function PulseComposer({
  task,
  initial,
  onPosted,
  onFailed,
  textareaRef,
}: {
  task: Task;
  initial: TaskPulse;
  onPosted: (update: TaskStatusUpdate, task: Task) => void;
  onFailed: (res: SaveFailure) => void;
  textareaRef?: Ref<HTMLTextAreaElement>;
}) {
  const [pulse, setPulse] = useState<TaskPulse>(initial);
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = usePendingAction();
  const left = PULSE_SUMMARY_MAX - summary.length;

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = TASK_PULSES.indexOf(pulse);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TASK_PULSES[(i + step + TASK_PULSES.length) % TASK_PULSES.length]!;
    setPulse(next);
    const group = e.currentTarget.parentElement;
    group?.querySelector<HTMLButtonElement>(`[data-pulse="${next}"]`)?.focus();
  }

  return (
    <form
      data-testid="task-pulse-form"
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const res = await postStatusPulseAction({
            taskId: task.id,
            version: task.version,
            pulse,
            summary,
          });
          if (!res.ok) {
            setError(res.message);
            onFailed(res);
            return;
          }
          setError(null);
          setSummary("");
          onPosted(res.update, res.task);
        });
      }}
    >
      <div role="radiogroup" aria-label="Status pulse" className="flex flex-wrap gap-1.5">
        {TASK_PULSES.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={pulse === p}
            tabIndex={pulse === p ? 0 : -1}
            data-pulse={p}
            onClick={() => setPulse(p)}
            onKeyDown={onKey}
            className="pm-pulse-choice border-input bg-background text-foreground inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium"
          >
            <span aria-hidden className="pm-pulse-dot size-2 rounded-full" />
            {PULSE_LABEL[p]}
          </button>
        ))}
      </div>
      <textarea
        ref={textareaRef}
        aria-label="Pulse summary"
        rows={2}
        maxLength={PULSE_SUMMARY_MAX}
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={
          pulse === "on_track"
            ? "e.g. Formwork done, pour booked for Friday"
            : pulse === "at_risk"
              ? "e.g. Steel delivery slipped two days"
              : "e.g. Waiting on the structural engineer's RFI answer"
        }
        className="border-input bg-background w-full resize-y rounded-md border px-2 py-1.5 text-sm"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={cn("text-xs tabular-nums", left < 20 ? "text-health-at-risk font-semibold" : "text-muted-foreground")}
          aria-live="polite"
        >
          {left} characters left
        </span>
        <Button type="submit" size="sm" className="rounded-md" disabled={pending || !summary.trim()}>
          {pending ? "Posting…" : "Post pulse"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">
        At risk and Blocked turn the task&apos;s at-risk flag on; On track turns it off. Status stays as it is.
      </p>
    </form>
  );
}

// ---------------------------------------------------------------- key decisions

/** Pinned comments, kept above the drawer's scrolling body. */
export function KeyDecisions({
  comments,
  canPin,
  pending,
  onUnpin,
  onJump,
}: {
  comments: TaskComment[];
  canPin: boolean;
  pending: boolean;
  onUnpin: (comment: TaskComment) => void;
  onJump: (commentId: string) => void;
}) {
  const { byId } = useMentionDirectory();
  const pins = keyDecisions(comments);
  if (!pins.length) return null;
  return (
    <section
      aria-label="Key decisions"
      data-testid="key-decisions"
      className="bg-accent-tint/40 border-b px-4 py-2"
    >
      <h3 className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase">
        <Pin aria-hidden className="size-3.5" />
        Key decisions
        <span className="tabular-nums">({pins.length})</span>
      </h3>
      <ul className="mt-1.5 max-h-32 space-y-1.5 overflow-y-auto pr-1">
        {pins.map((c) => (
          <li key={c.id} className="pm-activity-enter flex items-start gap-2 text-xs">
            <button
              type="button"
              className="min-w-0 flex-1 rounded-sm text-left hover:underline"
              onClick={() => onJump(c.id)}
              title="Show in the activity"
            >
              <span className="line-clamp-2">
                <MentionText text={c.body} />
              </span>
              <span className="text-muted-foreground block">
                {byId.get(c.author_id)?.name ?? c.author_name} · {formatDate(c.created_at)}
                {c.pinned_by_name ? ` · pinned by ${c.pinned_by_name}` : ""}
              </span>
            </button>
            {canPin ? (
              <button
                type="button"
                aria-label="Unpin key decision"
                title="Unpin"
                disabled={pending}
                onClick={() => onUnpin(c)}
                className="text-muted-foreground hover:text-foreground mt-0.5 rounded-sm disabled:opacity-50"
              >
                <PinOff aria-hidden className="size-3.5" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- timeline

type TimelineProps = {
  task: Task;
  activity: TaskActivity;
  filter: TimelineFilter;
  onFilter: (f: TimelineFilter) => void;
  canComment: boolean;
  /** Pinning needs edit rights on the task. */
  canPin: boolean;
  onComment: (comment: TaskComment) => void;
  onCommentChanged: (comment: TaskComment) => void;
  onFailed: (res: SaveFailure) => void;
  /** Input requests (1.12.0): who is looking, today, and who may cancel any. */
  viewerId?: string | null;
  today?: string;
  canCancelAnyRequest?: boolean;
  onRequestChanged?: (request: InputRequest) => void;
};

export function ActivityTimeline({
  task,
  activity,
  filter,
  onFilter,
  canComment,
  canPin,
  onComment,
  onCommentChanged,
  onFailed,
  viewerId = null,
  today = "",
  canCancelAnyRequest = false,
  onRequestChanged,
}: TimelineProps) {
  const [body, setBody] = useState("");
  const [pending, run] = usePendingAction();
  const [pinPending, runPin] = usePendingAction();
  const all = useMemo(() => buildTimeline(activity), [activity]);
  const items = useMemo(() => filterTimeline(all, filter), [all, filter]);
  const counts = useMemo(() => timelineCounts(all), [all]);

  function togglePin(c: TaskComment) {
    runPin(async () => {
      const res = await setCommentPinnedAction({ commentId: c.id, pinned: !c.pinned_at });
      if (!res.ok) {
        onFailed(res);
        return;
      }
      onCommentChanged(res.comment);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Show activity" className="bg-surface inline-flex rounded-full p-0.5">
          {TIMELINE_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => onFilter(f.key)}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                filter === f.key
                  ? "bg-elevated text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {f.label}
              <span className="ml-1 tabular-nums opacity-70">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {canComment ? (
        <form
          data-testid="task-comment-form"
          className="grid gap-2"
          // onSubmit, not a form action: React resets an action form when its
          // transition settles, which could blank the next comment mid-typing.
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            run(async () => {
              const res = await addCommentAction(fd);
              if (res.ok) {
                onComment(res.comment);
                setBody("");
              } else {
                onFailed(res);
              }
            });
          }}
        >
          <input type="hidden" name="task_id" value={task.id} />
          <MentionTextarea
            name="body"
            value={body}
            onValueChange={setBody}
            projectId={task.project_id}
            aria-label="Comment"
            className="bg-background"
            placeholder="Comment — type @ to mention someone (Ctrl+Enter to post)"
            required
          />
          <Button type="submit" size="sm" disabled={pending}>
            Post
          </Button>
        </form>
      ) : (
        <p data-testid="task-comment-readonly" className="text-muted-foreground text-sm">
          Comments are read-only for viewers.
        </p>
      )}

      {items.length ? (
        <ol aria-label="Activity" data-testid="task-activity" className="space-y-3">
          {items.map((item) => (
            <TimelineRow
              key={item.id}
              item={item}
              task={task}
              canComment={canComment}
              canPin={canPin}
              pinPending={pinPending}
              onTogglePin={togglePin}
              onComment={onComment}
              onFailed={onFailed}
              viewerId={viewerId}
              today={today}
              canCancelAnyRequest={canCancelAnyRequest}
              onRequestChanged={onRequestChanged}
            />
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground text-sm">
          {filter === "comments"
            ? "No comments yet."
            : filter === "changes"
              ? "No changes recorded yet."
              : "No activity yet."}
        </p>
      )}
    </div>
  );
}

function TimelineRow({
  item,
  task,
  canComment,
  canPin,
  pinPending,
  onTogglePin,
  onComment,
  onFailed,
  viewerId,
  today,
  canCancelAnyRequest,
  onRequestChanged,
}: {
  item: TimelineItem;
  task: Task;
  canComment: boolean;
  canPin: boolean;
  pinPending: boolean;
  onTogglePin: (c: TaskComment) => void;
  onComment: (c: TaskComment) => void;
  onFailed: (res: SaveFailure) => void;
  viewerId: string | null;
  today: string;
  canCancelAnyRequest: boolean;
  onRequestChanged?: (request: InputRequest) => void;
}) {
  const { byId } = useMentionDirectory();
  const rowCls = "pm-activity-enter flex gap-2 text-xs";
  switch (item.kind) {
    case "request":
      return (
        <InputRequestRow
          request={item.request}
          viewerId={viewerId}
          today={today}
          canCancelAny={canCancelAnyRequest}
          onChanged={(r) => onRequestChanged?.(r)}
          onFailed={onFailed}
        />
      );
    case "thread":
      return (
        <li data-kind="comment" className="pm-activity-enter text-sm">
          <ThreadView
            thread={item.thread}
            task={task}
            canComment={canComment}
            canPin={canPin}
            pinPending={pinPending}
            onTogglePin={onTogglePin}
            onComment={onComment}
            onFailed={onFailed}
          />
        </li>
      );
    case "pulse": {
      const u = item.update;
      return (
        <li data-kind="pulse" className={rowCls}>
          <span className="mt-0.5 w-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex flex-wrap items-center gap-1.5">
              <PulsePill view={{ pulse: u.pulse, source: "pulse", update: u }} />
              <Meta who={byId.get(u.author_id)?.name ?? u.author_name} at={u.created_at} />
            </p>
            <p className="text-foreground text-sm break-words whitespace-pre-wrap">{u.summary}</p>
          </div>
        </li>
      );
    }
    case "date": {
      const c = item.change;
      return (
        <li data-kind="dates" className={rowCls}>
          <CalendarClock aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p>
              <span className="font-semibold">Dates moved</span>{" "}
              <Meta
                who={byId.get(c.changed_by)?.name ?? c.changed_by_name}
                at={c.changed_at}
                extra={DATE_SOURCE_LABEL[c.source] ?? c.source}
              />
            </p>
            <p className="tabular-nums">
              <span className="text-muted-foreground">{range(c.old_start, c.old_due)}</span>
              {" ⇒ "}
              <span className="font-semibold">{range(c.new_start, c.new_due)}</span>
            </p>
            {c.reason ? <p className="break-words italic">“{c.reason}”</p> : null}
          </div>
        </li>
      );
    }
    case "status": {
      const e = item.event;
      return (
        <li data-kind="status" className={rowCls}>
          <CircleDot aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">
              {e.from_status
                ? `Status ${STATUS_LABEL[e.from_status] ?? e.from_status} → ${STATUS_LABEL[e.to_status] ?? e.to_status}`
                : `Created as ${STATUS_LABEL[e.to_status] ?? e.to_status}`}
            </span>{" "}
            <Meta
              who={(e.changed_by ? byId.get(e.changed_by)?.name : null) ?? e.changed_by_name ?? "System"}
              at={e.changed_at}
            />
          </p>
        </li>
      );
    }
    case "change": {
      const c = item.change;
      return (
        <li data-kind="change" className={rowCls}>
          <PencilLine aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p>
              <span className="font-semibold">{c.title}</span>{" "}
              <Meta who={c.actor_name ?? "System"} at={c.at} />
            </p>
            {c.details.length ? (
              <ul className="text-muted-foreground space-y-0.5">
                {c.details.map((d, i) => (
                  <li key={i} className="break-words">
                    {d}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </li>
      );
    }
  }
}

function CommentBlock({
  comment,
  reply,
  canPin,
  canReply,
  pinPending,
  onTogglePin,
  onReply,
}: {
  comment: TaskComment;
  reply?: boolean;
  canPin: boolean;
  canReply: boolean;
  pinPending: boolean;
  onTogglePin: (c: TaskComment) => void;
  onReply: () => void;
}) {
  const { byId } = useMentionDirectory();
  const name = byId.get(comment.author_id)?.name ?? comment.author_name;
  const pinned = Boolean(comment.pinned_at);
  return (
    <div
      id={`comment-${comment.id}`}
      data-comment={comment.id}
      data-pinned={pinned ? "" : undefined}
      className={cn("flex gap-2 rounded-md", reply ? "pm-activity-enter" : null)}
    >
      <Avatar name={name} small={reply} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs">
          <span className="text-foreground font-medium">{name}</span>
          <Meta at={comment.created_at} />
          {pinned ? (
            <span
              className="pm-activity-enter bg-accent-tint text-foreground inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
              title={comment.pinned_by_name ? `Pinned by ${comment.pinned_by_name}` : "Key decision"}
            >
              <Pin aria-hidden className="size-3" />
              Key decision
            </span>
          ) : null}
        </p>
        <MentionText text={comment.body} className="block text-sm" />
        {canReply || canPin ? (
          <div className="mt-1 flex flex-wrap gap-3 text-xs">
            {canReply ? (
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                onClick={onReply}
              >
                <Reply aria-hidden className="size-3.5" />
                Reply
              </button>
            ) : null}
            {canPin ? (
              <button
                type="button"
                disabled={pinPending}
                aria-label={pinned ? "Unpin key decision" : "Pin as key decision"}
                aria-pressed={pinned}
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 disabled:opacity-50"
                onClick={() => onTogglePin(comment)}
              >
                {pinned ? <PinOff aria-hidden className="size-3.5" /> : <Pin aria-hidden className="size-3.5" />}
                {pinned ? "Unpin" : "Pin as key decision"}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ThreadView({
  thread,
  task,
  canComment,
  canPin,
  pinPending,
  onTogglePin,
  onComment,
  onFailed,
}: {
  thread: CommentThread;
  task: Task;
  canComment: boolean;
  canPin: boolean;
  pinPending: boolean;
  onTogglePin: (c: TaskComment) => void;
  onComment: (c: TaskComment) => void;
  onFailed: (res: SaveFailure) => void;
}) {
  const [replying, setReplying] = useState(false);
  const [body, setBody] = useState("");
  const [pending, run] = usePendingAction();
  const formRef = useRef<HTMLFormElement>(null);
  const open = () => {
    setReplying(true);
    requestAnimationFrame(() => formRef.current?.querySelector("textarea")?.focus());
  };
  return (
    <div className="space-y-2">
      <CommentBlock
        comment={thread.comment}
        canPin={canPin}
        canReply={canComment}
        pinPending={pinPending}
        onTogglePin={onTogglePin}
        onReply={open}
      />
      {thread.replies.length || replying ? (
        <div className="border-border-subtle ml-3 space-y-2 border-l-2 pl-3" data-testid="task-replies">
          {thread.replies.map((r) => (
            <CommentBlock
              key={r.id}
              comment={r}
              reply
              canPin={canPin}
              canReply={canComment}
              pinPending={pinPending}
              onTogglePin={onTogglePin}
              onReply={open}
            />
          ))}
          {replying ? (
            <form
              ref={formRef}
              data-testid="task-reply-form"
              className="pm-activity-enter grid gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                run(async () => {
                  const res = await addCommentAction(fd);
                  if (res.ok) {
                    onComment(res.comment);
                    setBody("");
                    setReplying(false);
                  } else {
                    onFailed(res);
                  }
                });
              }}
            >
              <input type="hidden" name="task_id" value={task.id} />
              <input type="hidden" name="parent_id" value={thread.comment.id} />
              <MentionTextarea
                name="body"
                value={body}
                onValueChange={setBody}
                projectId={task.project_id}
                aria-label="Reply"
                rows={2}
                className="bg-background"
                placeholder="Reply — type @ to mention someone (Ctrl+Enter to post)"
                required
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="rounded-md" disabled={pending}>
                  {pending ? "Posting…" : "Post reply"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="rounded-md"
                  onClick={() => {
                    setReplying(false);
                    setBody("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
