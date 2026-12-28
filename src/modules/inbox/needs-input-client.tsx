"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  AtSign,
  BadgeCheck,
  CalendarClock,
  Check,
  CornerDownRight,
  Hand,
  MessageCircleQuestion,
  OctagonAlert,
} from "lucide-react";

import { refreshInboxCounts } from "@/components/layout/inbox-counts";
import { subscribeLive } from "@/components/live/live-connection";
import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { RoleAvatar } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  acknowledgeItemAction,
  getNeedsInputAction,
  quickReplyAction,
} from "@/modules/inbox/actions";
import {
  NEEDS_INPUT_KINDS,
  NEEDS_INPUT_KIND_LABEL,
  summarizeNeedsInput,
  type NeedsInputItem,
  type NeedsInputKind,
} from "@/modules/inbox/needs-input";
import type { NeedsInput } from "@/modules/inbox/needs-input-server";
import { ANSWER_MAX } from "@/modules/input-requests/model";

/** Live records behind the list: refetch when one of these changes. */
const LIVE_TYPES = new Set([
  "input_request",
  "mention",
  "approval",
  "inbox_ack",
  "task",
  "contract_deadline",
]);
const REFRESH_MS = 500;
const LEAVE_MS = 200;

const KIND_ICON: Record<NeedsInputKind, typeof AtSign> = {
  request: MessageCircleQuestion,
  mention: AtSign,
  approval: BadgeCheck,
  ball: Hand,
  deadline: CalendarClock,
};

type Filter = "all" | NeedsInputKind;

function DuePill({ item }: { item: NeedsInputItem }) {
  if (!item.dueLabel) return null;
  return (
    <span
      data-testid="needs-input-due"
      data-tone={item.due}
      title={item.deadline ? formatDate(item.deadline, { withTime: item.kind === "approval" }) : undefined}
      className="pm-request-pill inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs leading-none font-semibold whitespace-nowrap tabular-nums"
    >
      <span aria-hidden className="pm-request-dot size-1.5 rounded-full" />
      {item.dueLabel}
    </span>
  );
}

function ItemRow({
  item,
  leaving,
  onDone,
}: {
  item: NeedsInputItem;
  leaving: boolean;
  onDone: (item: NeedsInputItem, message: string) => void;
}) {
  const [replying, setReplying] = useState(false);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const Icon = KIND_ICON[item.kind];
  const commentReply =
    item.kind === "mention" || item.kind === "ball" || item.kind === "deadline";

  function reply() {
    run(async () => {
      const res = await quickReplyAction({ kind: item.kind, id: item.id, body });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setError(null);
      onDone(
        item,
        item.kind === "request"
          ? `Answer sent to ${item.actor?.name ?? "the asker"}.`
          : "Reply posted on the task."
      );
    });
  }

  function acknowledge() {
    run(async () => {
      const res = await acknowledgeItemAction({ kind: item.kind, id: item.id });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setError(null);
      onDone(item, "Acknowledged.");
    });
  }

  return (
    <li
      data-testid="needs-input-item"
      data-kind={item.kind}
      data-due={item.due}
      data-status={item.kind === "request" ? "open" : undefined}
      data-blocking={item.blocking ? "" : undefined}
      className={cn(
        "pm-activity-enter pm-request-row flex gap-3 px-5 py-4",
        leaving && "pm-needs-input-leaving"
      )}
    >
      {item.actor ? (
        <RoleAvatar name={item.actor.name} role={null} size="sm" />
      ) : (
        <span
          aria-hidden
          className="bg-accent-tint text-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-full"
        >
          <Icon className="size-4" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-muted-foreground inline-flex items-center gap-1 text-xs ">
            <Icon aria-hidden className="size-3.5" />
            {NEEDS_INPUT_KIND_LABEL[item.kind]}
          </span>
          {item.blocking ? (
            <span
              data-tone="blocked"
              className="pm-request-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs leading-none font-semibold"
            >
              <OctagonAlert aria-hidden className="size-3" />
              Blocking
            </span>
          ) : null}
          <DuePill item={item} />
        </div>
        <p className="font-medium break-words">{item.title}</p>
        {item.body ? (
          <div className="text-sm break-words">
            {item.kind === "mention" ? (
              <MentionText text={item.body} />
            ) : (
              <span className="whitespace-pre-wrap">{item.body}</span>
            )}
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          {[
            item.projectLabel,
            item.kind !== "ball" && item.kind !== "deadline" ? item.taskTitle : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          {item.projectLabel || item.taskTitle ? " · " : ""}
          <time dateTime={item.createdAt}>{item.createdAt ? formatDate(item.createdAt, { withTime: true }) : ""}</time>
        </p>

        {replying ? (
          <form
            data-testid="needs-input-reply-form"
            className="grid gap-1.5 pt-1"
            onSubmit={(e) => {
              e.preventDefault();
              reply();
            }}
          >
            {commentReply && item.projectId ? (
              <MentionTextarea
                value={body}
                onValueChange={setBody}
                projectId={item.projectId}
                aria-label="Quick reply"
                rows={2}
                maxLength={ANSWER_MAX}
                className="bg-background"
                placeholder="Reply — type @ to mention someone (Ctrl+Enter to send)"
                required
              />
            ) : (
              <textarea
                aria-label="Quick reply"
                rows={2}
                required
                autoFocus
                maxLength={ANSWER_MAX}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Your answer (Ctrl+Enter to send)"
                className="border-input bg-background w-full resize-y rounded-md border px-2 py-1.5 text-sm"
              />
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                className="rounded-md"
                data-testid="needs-input-send"
                disabled={pending || !body.trim()}
              >
                {pending ? "Sending…" : item.kind === "request" ? "Send answer" : "Post reply"}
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
        ) : (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {item.canReply ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 rounded-md text-xs"
                data-testid="needs-input-reply"
                disabled={pending}
                onClick={() => setReplying(true)}
              >
                <CornerDownRight aria-hidden className="size-3.5" />
                Quick reply
              </Button>
            ) : null}
            {item.canAcknowledge ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 rounded-md text-xs"
                data-testid="needs-input-ack"
                disabled={pending}
                title={
                  item.kind === "approval" || item.kind === "ball" || item.kind === "deadline"
                    ? "Hide it until it changes"
                    : "Mark it seen without replying"
                }
                onClick={acknowledge}
              >
                <Check aria-hidden className="size-3.5" />
                Acknowledge
              </Button>
            ) : null}
            {item.href ? (
              <Link
                href={item.href}
                prefetch={false}
                data-testid="needs-input-open"
                className="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline"
              >
                {item.kind === "approval" ? "Open approvals" : "Open"}
              </Link>
            ) : null}
          </div>
        )}
        {error ? (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}

/** The copy read later on the server (an older one arriving late is dropped). */
function newest(cur: NeedsInput, next: NeedsInput) {
  return next.asOf >= cur.asOf ? next : cur;
}

export function NeedsInputClient({
  initial,
  limit,
}: {
  initial: NeedsInput;
  /** Home (1.56.0): only the first few, without the kind filter. */
  limit?: number;
}) {
  const [data, setData] = useState(initial);
  const [filter, setFilter] = useState<Filter>("all");
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const [status, setStatus] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A server refresh (router.refresh from the live stream) brings new props.
  // The newest copy wins, whichever way it came: a refresh that started
  // before a push can land after the fetch the push made.
  useEffect(() => setData((cur) => newest(cur, initial)), [initial]);

  const refetch = useCallback(async () => {
    try {
      const next = await getNeedsInputAction();
      setData((cur) => newest(cur, next));
    } catch {
      /* keep what is shown */
    }
  }, []);

  useEffect(() => {
    /** Something changed while the tab was hidden: refetch when shown. */
    let stale = false;
    const schedule = (delay = REFRESH_MS) => {
      if (document.visibilityState !== "visible") {
        stale = true;
        return;
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refetch(), delay);
    };
    const unsubscribe = subscribeLive((msg) => {
      // A mention, request or answer for me was just saved, or the stream
      // is back after a gap (1.20.0): fetch now, not after a debounce.
      if (msg.type === "talk" ? msg.talk.forMe : msg.type === "resync") schedule(0);
      else if (msg.type === "notify") schedule();
      else if (msg.type === "change" && LIVE_TYPES.has(msg.event.entityType)) schedule();
    });
    const onFocus = () => schedule();
    const onVisible = () => {
      if (document.visibilityState === "visible" && stale) {
        stale = false;
        schedule(0);
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [refetch]);

  function onDone(item: NeedsInputItem, message: string) {
    setStatus(message);
    setLeaving((s) => new Set(s).add(item.key));
    refreshInboxCounts();
    setTimeout(() => {
      setData((d) => {
        const items = d.items.filter((i) => i.key !== item.key);
        return { ...d, items, summary: summarizeNeedsInput(items) };
      });
      setLeaving((s) => {
        const next = new Set(s);
        next.delete(item.key);
        return next;
      });
    }, LEAVE_MS);
  }

  const { items, summary } = data;
  const matching = filter === "all" ? items : items.filter((i) => i.kind === filter);
  const shown = limit ? matching.slice(0, limit) : matching;

  return (
    <section className="flex flex-col gap-3" aria-label="Needs my input" data-testid="needs-input">
      <div className={cn("flex flex-wrap items-center justify-between gap-2", limit && "hidden")}>
        <p className="text-sm" data-testid="needs-input-summary">
          {summary.total ? (
            <>
              <span className="font-semibold tabular-nums">{summary.total}</span>{" "}
              {summary.total === 1 ? "thing needs" : "things need"} your input
              {summary.overdue ? (
                <>
                  {" · "}
                  <span className="text-status-blocked font-semibold tabular-nums">{summary.overdue} overdue</span>
                </>
              ) : null}
              {summary.blockers ? (
                <>
                  {" · "}
                  <span className="font-semibold tabular-nums">
                    {summary.blockers} blocker{summary.blockers === 1 ? "" : "s"}
                  </span>
                </>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">Nothing needs your input right now.</span>
          )}
        </p>
        {summary.total ? (
          <div role="group" aria-label="Show" className="bg-surface inline-flex flex-wrap rounded-full p-0.5">
            {(["all", ...NEEDS_INPUT_KINDS] as Filter[]).map((k) => {
              const count = k === "all" ? summary.total : summary.byKind[k];
              if (k !== "all" && !count) return null;
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    filter === k
                      ? "bg-elevated text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {k === "all" ? "All" : NEEDS_INPUT_KIND_LABEL[k]}
                  <span className="ml-1 tabular-nums opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {status ?? ""}
      </p>
      <ul className={cn("divide-y", !limit && "bg-elevated rounded-xl border")}>
        {shown.length === 0 ? (
          <li className="text-muted-foreground p-6 text-center text-sm">
            {summary.total ? "Nothing of this kind." : "You’re all caught up. Mentions, questions for you, approvals due and tasks in your court will show here."}
          </li>
        ) : (
          shown.map((item) => (
            <ItemRow key={item.key} item={item} leaving={leaving.has(item.key)} onDone={onDone} />
          ))
        )}
      </ul>
    </section>
  );
}
