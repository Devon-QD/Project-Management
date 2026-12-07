"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { CheckCheck, MessageCircleQuestion, OctagonAlert, X } from "lucide-react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  acknowledgeInputRequestAction,
  answerInputRequestAction,
  cancelInputRequestAction,
  createInputRequestAction,
  listRequestRecipientsAction,
} from "@/modules/input-requests/actions";
import {
  ANSWER_MAX,
  INPUT_REQUEST_STATUS_LABEL,
  QUESTION_MAX,
  daysUntil,
  deadlineLabel,
  type InputRequest,
} from "@/modules/input-requests/model";
import type { Task, TaskStatusUpdate } from "@/modules/tasks/store";

type SaveFailure = { error?: string; message?: string; task?: Task };

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- pills

/** Waiting / Answered / Acknowledged / Cancelled on the 1.9.0 status tokens. */
export function RequestStatusPill({
  request,
  className,
}: {
  request: Pick<InputRequest, "status" | "blocking">;
  className?: string;
}) {
  const tone =
    request.status === "open" ? (request.blocking ? "blocked" : "waiting") : request.status;
  return (
    <span
      data-testid="request-status"
      data-status={request.status}
      data-tone={tone}
      className={cn(
        "pm-request-pill inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-none font-semibold whitespace-nowrap",
        className
      )}
    >
      <span aria-hidden className="pm-request-dot size-1.5 rounded-full" />
      {request.status === "open" && request.blocking ? "Blocking" : INPUT_REQUEST_STATUS_LABEL[request.status]}
    </span>
  );
}

/** Deadline in words, coloured when it is close or past (open requests only). */
export function DeadlineText({
  deadline,
  today,
  open,
}: {
  deadline: string | null;
  today: string;
  open: boolean;
}) {
  if (!deadline) return null;
  const n = daysUntil(deadline, today);
  const label = open ? deadlineLabel(deadline, today) : `Deadline ${formatDate(deadline)}`;
  return (
    <span
      className={cn(
        "tabular-nums",
        open && n !== null && n < 0
          ? "text-status-blocked font-semibold"
          : open && n !== null && n <= 1
            ? "text-health-at-risk font-semibold"
            : "text-muted-foreground"
      )}
      title={formatDate(deadline)}
    >
      {label}
    </span>
  );
}

/** Header pill: "2 open requests", jumps to the first one. */
export function OpenRequestsPill({
  requests,
  onJump,
}: {
  requests: InputRequest[];
  onJump: (requestId: string) => void;
}) {
  const open = requests.filter((r) => r.status === "open");
  if (!open.length) return null;
  const blocking = open.some((r) => r.blocking);
  const first =
    open.find((r) => r.blocking) ?? [...open].sort((a, b) => (a.deadline ?? "9").localeCompare(b.deadline ?? "9"))[0]!;
  return (
    <button
      type="button"
      data-testid="open-requests-pill"
      data-tone={blocking ? "blocked" : "waiting"}
      onClick={() => onJump(first.id)}
      title="Show in the activity"
      className="pm-request-pill pm-pulse-enter inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-none font-semibold whitespace-nowrap hover:brightness-95 focus-visible:outline-2"
    >
      <span aria-hidden className="pm-request-dot size-1.5 rounded-full" />
      {open.length === 1 ? `Waiting on ${first.to_name}` : `${open.length} open requests`}
    </button>
  );
}

// ---------------------------------------------------------------- form

type Recipient = { id: string; name: string; role: string | null; member: boolean };

/**
 * Flag blocker / Request input: pick another project member, a short
 * question and a deadline; "This blocks the task" also posts a Blocked
 * status pulse when you can edit the task.
 */
export function RequestInputForm({
  task,
  today,
  canEditTask,
  onCreated,
  onCancel,
  onFailed,
}: {
  task: Task;
  today: string;
  canEditTask: boolean;
  onCreated: (res: {
    request: InputRequest;
    task: Task;
    pulse: TaskStatusUpdate | null;
    pulseNote: string | null;
  }) => void;
  onCancel: () => void;
  onFailed: (res: SaveFailure) => void;
}) {
  const [people, setPeople] = useState<Recipient[] | null>(null);
  const [to, setTo] = useState("");
  const [question, setQuestion] = useState("");
  const [deadline, setDeadline] = useState(() => addDays(today, 2));
  const [blocking, setBlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const firstRef = useRef<HTMLSelectElement>(null);
  const ids = useId();

  useEffect(() => {
    let live = true;
    void listRequestRecipientsAction(task.id).then((list) => {
      if (live) setPeople(list);
    });
    return () => {
      live = false;
    };
  }, [task.id]);

  useEffect(() => {
    firstRef.current?.focus({ preventScroll: true });
  }, [people]);

  const left = QUESTION_MAX - question.length;

  return (
    <form
      data-testid="request-input-form"
      aria-label="Flag blocker or request input"
      className="pm-activity-enter bg-accent-tint/40 grid gap-2.5 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!to) {
          setError("Pick someone to ask.");
          return;
        }
        run(async () => {
          const res = await createInputRequestAction({
            taskId: task.id,
            version: task.version,
            toUserId: to,
            question,
            deadline,
            blocking,
          });
          if (!res.ok) {
            setError(res.message);
            onFailed(res);
            return;
          }
          setError(null);
          onCreated(res);
        });
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <MessageCircleQuestion aria-hidden className="size-4" />
          Flag blocker / Request input
        </h3>
        <button
          type="button"
          aria-label="Close the request form"
          onClick={onCancel}
          className="text-muted-foreground hover:text-foreground rounded-sm"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <label className="grid gap-1 text-xs font-medium" htmlFor={`${ids}-to`}>
        Ask
        <select
          id={`${ids}-to`}
          ref={firstRef}
          data-testid="request-to"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          disabled={!people}
          required
          className="border-input bg-background h-8 rounded-md border px-2 text-sm font-normal"
        >
          <option value="">{people ? (people.length ? "Pick a project member…" : "No one else is on this project") : "Loading people…"}</option>
          {(people ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.role ? ` · ${p.role}` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs font-medium" htmlFor={`${ids}-q`}>
        Question
        <textarea
          id={`${ids}-q`}
          data-testid="request-question"
          rows={2}
          required
          maxLength={QUESTION_MAX}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="e.g. Which concrete mix do we use for the slab?"
          className="border-input bg-background w-full resize-y rounded-md border px-2 py-1.5 text-sm font-normal"
        />
        <span
          aria-live="polite"
          className={cn("justify-self-end text-[11px] font-normal tabular-nums", left < 40 ? "text-health-at-risk" : "text-muted-foreground")}
        >
          {left} characters left
        </span>
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-medium" htmlFor={`${ids}-d`}>
          Deadline
          <input
            id={`${ids}-d`}
            data-testid="request-deadline"
            type="date"
            required
            min={today}
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            className="border-input bg-background h-8 rounded-md border px-2 text-sm font-normal"
          />
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={blocking}
          data-testid="request-blocking"
          onClick={() => setBlocking((b) => !b)}
          className="pm-block-switch inline-flex h-8 items-center gap-2 rounded-full pr-1 text-xs font-medium"
        >
          <span aria-hidden className="pm-block-switch__track">
            <span className="pm-block-switch__thumb" />
          </span>
          This blocks the task
        </button>
      </div>
      {blocking ? (
        <p className="text-muted-foreground flex items-start gap-1.5 text-xs">
          <OctagonAlert aria-hidden className="text-status-blocked mt-px size-3.5 shrink-0" />
          {canEditTask
            ? "Also posts a Blocked status pulse, which turns the task's at-risk flag on."
            : "You can view this task but not change it, so no Blocked pulse will be posted."}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          className="rounded-md"
          data-testid="request-send"
          disabled={pending || !question.trim() || !to}
        >
          {pending ? "Sending…" : blocking ? "Flag blocker" : "Send request"}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="rounded-md" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- timeline row

/**
 * One request in the activity timeline: who asked whom, the question, its
 * deadline and state, the answer once given. The person asked can answer or
 * acknowledge; the asker can cancel while it is open.
 */
export function InputRequestRow({
  request,
  viewerId,
  today,
  canCancelAny,
  onChanged,
  onFailed,
}: {
  request: InputRequest;
  viewerId: string | null;
  today: string;
  /** May cancel anyone's request (tasks.manage). */
  canCancelAny: boolean;
  onChanged: (request: InputRequest) => void;
  onFailed: (res: SaveFailure) => void;
}) {
  const { byId } = useMentionDirectory();
  const [answering, setAnswering] = useState(false);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const from = byId.get(request.from_user_id)?.name ?? request.from_name;
  const to = byId.get(request.to_user_id)?.name ?? request.to_name;
  const open = request.status === "open";
  const mine = viewerId === request.to_user_id;
  const asked = viewerId === request.from_user_id;

  function act(fn: () => Promise<{ ok: boolean; message?: string; request?: InputRequest; error?: string }>) {
    run(async () => {
      const res = await fn();
      if (!res.ok || !res.request) {
        setError(res.message ?? "Could not save");
        onFailed(res);
        return;
      }
      setError(null);
      setAnswering(false);
      setAnswer("");
      onChanged(res.request);
    });
  }

  return (
    <li
      id={`request-${request.id}`}
      data-kind="request"
      data-testid="input-request"
      data-status={request.status}
      data-blocking={request.blocking ? "" : undefined}
      className="pm-activity-enter pm-request-row flex gap-2 rounded-md text-xs"
    >
      {request.blocking ? (
        <OctagonAlert aria-hidden className="text-status-blocked mt-0.5 size-4 shrink-0" />
      ) : (
        <MessageCircleQuestion aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span>
            <span className="text-foreground font-semibold">{from}</span> asked{" "}
            <span className="text-foreground font-semibold">{to}</span>
          </span>
          <RequestStatusPill request={request} />
          <DeadlineText deadline={request.deadline} today={today} open={open} />
        </p>
        <p className="text-foreground text-sm break-words whitespace-pre-wrap">{request.question}</p>
        <p className="text-muted-foreground">
          <time dateTime={request.created_at}>{formatDate(request.created_at, { withTime: true })}</time>
          {request.status === "acknowledged" && request.acknowledged_at
            ? ` · acknowledged ${formatDate(request.acknowledged_at, { withTime: true })}`
            : ""}
          {request.status === "cancelled" && request.cancelled_at
            ? ` · cancelled by ${request.cancelled_by_name ?? "someone"} ${formatDate(request.cancelled_at, { withTime: true })}`
            : ""}
        </p>
        {request.status === "answered" && request.answer ? (
          <div data-testid="request-answer" className="border-status-on-track/50 bg-elevated ml-0.5 space-y-0.5 rounded-md border-l-2 px-2 py-1.5">
            <p className="text-muted-foreground flex items-center gap-1">
              <CheckCheck aria-hidden className="text-status-on-track size-3.5" />
              <span className="text-foreground font-medium">{to}</span> answered
              {request.answered_at ? (
                <>
                  {" · "}
                  <time dateTime={request.answered_at}>{formatDate(request.answered_at, { withTime: true })}</time>
                </>
              ) : null}
            </p>
            <p className="text-foreground text-sm break-words whitespace-pre-wrap">{request.answer}</p>
          </div>
        ) : null}
        {open && (mine || asked || canCancelAny) ? (
          answering ? (
            <form
              className="grid gap-1.5 pt-1"
              data-testid="request-answer-form"
              onSubmit={(e) => {
                e.preventDefault();
                act(() => answerInputRequestAction({ requestId: request.id, answer }));
              }}
            >
              <textarea
                aria-label="Answer"
                rows={2}
                maxLength={ANSWER_MAX}
                required
                autoFocus
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                className="border-input bg-background w-full resize-y rounded-md border px-2 py-1.5 text-sm"
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="rounded-md" disabled={pending || !answer.trim()}>
                  {pending ? "Sending…" : "Send answer"}
                </Button>
                <Button type="button" size="sm" variant="ghost" className="rounded-md" onClick={() => setAnswering(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-3 pt-0.5">
              {mine ? (
                <>
                  <button
                    type="button"
                    className="text-foreground font-medium hover:underline"
                    onClick={() => setAnswering(true)}
                  >
                    Answer
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                    onClick={() => act(() => acknowledgeInputRequestAction(request.id))}
                  >
                    Acknowledge
                  </button>
                </>
              ) : null}
              {asked || canCancelAny ? (
                <button
                  type="button"
                  disabled={pending}
                  className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                  onClick={() => act(() => cancelInputRequestAction(request.id))}
                >
                  Cancel request
                </button>
              ) : null}
            </div>
          )
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}
