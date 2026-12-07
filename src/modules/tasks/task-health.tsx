"use client";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { MentionText } from "@/components/mentions/mention-text";
import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatDate, formatDayMonth } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PULSE_LABEL, TASK_PULSES, type TaskPulse } from "@/modules/tasks/activity";
import { postStatusPulseAction } from "@/modules/tasks/activity-actions";
import {
  CLOSE_REASON_LABEL,
  ENTRY_KIND_LABEL,
  EPISODE_LEVEL_LABEL,
  EPISODE_NOTE_MAX,
  episodeHeadline,
  type EpisodeLevel,
  type TaskRiskEpisode,
} from "@/modules/tasks/episodes";
import type { Task, TaskStatusUpdate } from "@/modules/tasks/store";

type SaveFailure = { error?: string; message?: string; task?: Task };

/** A Status-list choice handed to Health (Blocked, or leaving Blocked). */
export type HealthRequest = {
  pulse: TaskPulse;
  /** Leaving Blocked from the Status list: the status picked there. */
  status?: "todo" | "in_progress";
  /** Changes on every request, so the same choice twice still opens the form. */
  nonce: number;
};

type Mode =
  | { kind: "open"; level: EpisodeLevel }
  | { kind: "note" }
  | { kind: "level"; level: EpisodeLevel }
  | { kind: "target" }
  | { kind: "close"; status?: "todo" | "in_progress" };

const dm = (iso: string) => formatDayMonth(iso, false);

/**
 * Health (1.46.0, was "Status pulse"): On track, At risk or Blocked, as
 * an episode with a start, a back-on-track date and dated notes. One place
 * for the task's health; the Status list keeps the stage of the work, and
 * Blocked there opens this same form.
 */
export const HealthSection = memo(function HealthSection({
  task,
  episodes,
  updates,
  today,
  canEdit,
  request,
  onRequestHandled,
  onSaved,
  onFailed,
}: {
  task: Task;
  /** The task's episodes, newest first. */
  episodes: readonly TaskRiskEpisode[];
  /** The task's pulses, newest first. */
  updates: readonly TaskStatusUpdate[];
  today: string;
  canEdit: boolean;
  request: HealthRequest | null;
  onRequestHandled: () => void;
  onSaved: (update: TaskStatusUpdate, task: Task, episode: TaskRiskEpisode | null) => void;
  onFailed: (res: SaveFailure) => void;
}) {
  const open = episodes.find((e) => e.closed_on == null) ?? null;
  const earlier = episodes.filter((e) => e.closed_on != null);
  const [mode, setMode] = useState<Mode | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const current: TaskPulse = open ? open.level : task.at_risk ? "at_risk" : "on_track";
  const entries = useMemo(
    () => (open ? updates.filter((u) => u.episode_id === open.id) : []),
    [open, updates]
  );

  // A choice made in the Status list opens the matching form here.
  useEffect(() => {
    if (!request) return;
    onRequestHandled();
    if (!canEdit) return;
    if (request.pulse === "on_track") {
      setMode({ kind: "close", status: request.status });
    } else if (!open) {
      setMode({ kind: "open", level: request.pulse });
    } else if (open.level !== request.pulse) {
      setMode({ kind: "level", level: request.pulse });
    }
  }, [request, open, canEdit, onRequestHandled]);

  useEffect(() => {
    if (!mode) return;
    const el = formRef.current;
    el?.scrollIntoView({ block: "nearest" });
    el?.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
  }, [mode]);

  function choose(p: TaskPulse) {
    if (!canEdit) return;
    if (p === current && (open || p === "on_track")) {
      setMode(null);
      return;
    }
    if (p === "on_track") setMode(open || task.at_risk ? { kind: "close" } : null);
    else if (!open) setMode({ kind: "open", level: p });
    else setMode({ kind: "level", level: p });
  }

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = TASK_PULSES.indexOf(current);
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = TASK_PULSES[(i + step + TASK_PULSES.length) % TASK_PULSES.length]!;
    e.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-pulse="${next}"]`)
      ?.focus();
  }

  const shown: TaskPulse =
    mode?.kind === "open" || mode?.kind === "level"
      ? mode.level
      : mode?.kind === "close"
        ? "on_track"
        : current;

  return (
    <div id="task-pulse" data-testid="task-health" className="space-y-2 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground w-14 text-xs font-semibold uppercase">Health</span>
        <div role="radiogroup" aria-label="Health" className="flex flex-wrap gap-1.5">
          {TASK_PULSES.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={shown === p}
              tabIndex={shown === p ? 0 : -1}
              data-pulse={p}
              disabled={!canEdit}
              onClick={() => choose(p)}
              onKeyDown={onKey}
              className="pm-pulse-choice border-input bg-background text-foreground inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium disabled:opacity-70"
            >
              <span aria-hidden className="pm-pulse-dot size-2 rounded-full" />
              {PULSE_LABEL[p]}
            </button>
          ))}
        </div>
      </div>

      {open ? (
        <EpisodeCard
          episode={open}
          entries={entries}
          today={today}
          canEdit={canEdit}
          onAction={(m) => setMode(m)}
        />
      ) : task.at_risk && !mode ? (
        <p className="text-muted-foreground text-xs">
          Flagged at risk without a back-on-track date. Choose At risk or Blocked to add one.
        </p>
      ) : null}

      {mode ? (
        <HealthForm
          key={`${mode.kind}-${"level" in mode ? mode.level : ""}`}
          formRef={formRef}
          task={task}
          episode={open}
          mode={mode}
          today={today}
          onCancel={() => setMode(null)}
          onFailed={onFailed}
          onSaved={(update, t, ep) => {
            setMode(null);
            onSaved(update, t, ep);
          }}
        />
      ) : null}

      {earlier.length ? (
        <details className="text-xs">
          <summary className="text-muted-foreground cursor-pointer">
            Earlier at risk or blocked ({earlier.length})
          </summary>
          <ul className="mt-1 space-y-1">
            {earlier.map((e) => (
              <li key={e.id} data-testid="task-episode-earlier">
                <span className="font-medium">{EPISODE_LEVEL_LABEL[e.level]}</span> {dm(e.since)} –{" "}
                {e.closed_on ? dm(e.closed_on) : "…"}
                {e.close_reason ? ` · ${CLOSE_REASON_LABEL[e.close_reason]}` : ""}
                {e.target ? ` · target ${dm(e.target)}` : ""}
                {e.target_moves ? ` (moved ${e.target_moves}×)` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
});

function EpisodeCard({
  episode,
  entries,
  today,
  canEdit,
  onAction,
}: {
  episode: TaskRiskEpisode;
  entries: readonly TaskStatusUpdate[];
  today: string;
  canEdit: boolean;
  onAction: (m: Mode) => void;
}) {
  const [all, setAll] = useState(false);
  const head = episodeHeadline(episode, today, dm);
  const shown = all ? entries : entries.slice(0, 4);
  const blocked = episode.level === "blocked";
  return (
    <div
      data-testid="task-episode"
      data-level={episode.level}
      data-late={head.late || undefined}
      className={cn(
        "space-y-2 rounded-md border p-2.5 text-xs",
        blocked ? "border-destructive/50 bg-destructive/5" : "border-health-at-risk/50 bg-health-at-risk/5"
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className={cn("font-semibold", blocked ? "text-destructive" : "text-health-at-risk")}>
          {head.title}
        </span>
        {head.due ? (
          <span
            data-testid="task-episode-due"
            className={cn(head.late || !episode.target ? "text-destructive font-semibold" : "text-muted-foreground")}
          >
            {head.due}
            {episode.target_moves ? ` · moved ${episode.target_moves}×` : ""}
          </span>
        ) : null}
      </div>
      {entries.length ? (
        <ol className="border-border space-y-1.5 border-l-2 pl-2.5" aria-label="Episode history">
          {shown.map((u) => (
            <li key={u.id} data-testid="task-episode-entry">
              <div className="text-muted-foreground">
                {formatDate(u.created_at, { withTime: true })} · {u.author_name}
                {u.entry_kind && u.entry_kind !== "note" ? ` · ${entryWords(u)}` : ""}
              </div>
              <div className="whitespace-pre-wrap">
                <MentionText text={u.summary} />
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {entries.length > shown.length || all ? (
        <button type="button" className="text-muted-foreground underline" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${entries.length} notes`}
        </button>
      ) : null}
      {canEdit ? (
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="outline" className="h-7 rounded-md text-xs" onClick={() => onAction({ kind: "note" })}>
            Add note
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-7 rounded-md text-xs" onClick={() => onAction({ kind: "target" })}>
            {episode.target ? "Move date" : "Set date"}
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-7 rounded-md text-xs" onClick={() => onAction({ kind: "close" })}>
            Back on track
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function entryWords(u: TaskStatusUpdate): string {
  const kind = u.entry_kind ?? "note";
  if (kind === "level" && (u.pulse === "at_risk" || u.pulse === "blocked")) {
    return `now ${EPISODE_LEVEL_LABEL[u.pulse]}`;
  }
  if (kind === "target" && u.target_date) return `date moved to ${dm(u.target_date)}`;
  if (kind === "open" && u.target_date) return `started, back on track by ${dm(u.target_date)}`;
  return ENTRY_KIND_LABEL[kind].toLowerCase();
}

const STATUS_WORD = { todo: "To do", in_progress: "In progress" } as const;

function HealthForm({
  formRef,
  task,
  episode,
  mode,
  today,
  onCancel,
  onSaved,
  onFailed,
}: {
  formRef: React.Ref<HTMLFormElement>;
  task: Task;
  episode: TaskRiskEpisode | null;
  mode: Mode;
  today: string;
  onCancel: () => void;
  onSaved: (update: TaskStatusUpdate, task: Task, episode: TaskRiskEpisode | null) => void;
  onFailed: (res: SaveFailure) => void;
}) {
  const [note, setNote] = useState("");
  const [since, setSince] = useState(today);
  const [target, setTarget] = useState(episode?.target && episode.target >= today ? episode.target : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = usePendingAction();
  const left = EPISODE_NOTE_MAX - note.length;
  const needsTarget = mode.kind === "open" || mode.kind === "target";
  const level: EpisodeLevel | null =
    mode.kind === "open" || mode.kind === "level" ? mode.level : episode?.level ?? null;

  const heading =
    mode.kind === "open"
      ? `Mark ${EPISODE_LEVEL_LABEL[mode.level].toLowerCase()}`
      : mode.kind === "level"
        ? `Change to ${EPISODE_LEVEL_LABEL[mode.level]}`
        : mode.kind === "target"
          ? episode?.target
            ? "Move the back-on-track date"
            : "Set a back-on-track date"
          : mode.kind === "close"
            ? "Back on track"
            : "Add a note";
  const placeholder =
    mode.kind === "close"
      ? "What fixed it, e.g. RFI answered, steel delivered"
      : mode.kind === "target"
        ? "Why the date moves, e.g. engineer back on Monday"
        : level === "blocked"
          ? "What is it blocked on, e.g. waiting on the structural engineer's RFI answer"
          : "What puts it at risk, e.g. steel delivery slipped two days";

  return (
    <form
      ref={formRef}
      data-testid="task-health-form"
      data-mode={mode.kind}
      className="bg-background grid gap-2 rounded-md border p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!note.trim()) {
          setError(mode.kind === "target" ? "Say why the date moves." : "Write a short note.");
          return;
        }
        if (needsTarget && !target) {
          setError("Pick a back-on-track date.");
          return;
        }
        const pulse: TaskPulse = mode.kind === "close" ? "on_track" : level ?? "at_risk";
        run(async () => {
          const res = await postStatusPulseAction({
            taskId: task.id,
            version: task.version,
            pulse,
            summary: note,
            ...(mode.kind === "open" ? { since, target } : {}),
            ...(mode.kind === "target" || (mode.kind === "level" && target && target !== episode?.target)
              ? { target }
              : {}),
            ...(mode.kind === "close" && mode.status ? { status: mode.status } : {}),
          });
          if (!res.ok) {
            setError(res.message);
            onFailed(res);
            return;
          }
          setError(null);
          onSaved(res.update, res.task, res.episode ?? null);
        });
      }}
    >
      <p className="text-xs font-semibold">{heading}</p>
      {mode.kind === "open" ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">Since</span>
            <input
              type="date"
              aria-label="Since"
              value={since}
              max={today}
              required
              onChange={(e) => setSince(e.target.value)}
              className="border-input bg-background h-8 rounded-md border px-2 text-sm"
            />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">Back on track by</span>
            <input
              type="date"
              aria-label="Back on track by"
              value={target}
              min={since > today ? since : today}
              required
              onChange={(e) => setTarget(e.target.value)}
              className="border-input bg-background h-8 rounded-md border px-2 text-sm"
            />
          </label>
        </div>
      ) : mode.kind === "target" ? (
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Back on track by</span>
          <input
            type="date"
            aria-label="Back on track by"
            value={target}
            min={today}
            required
            onChange={(e) => setTarget(e.target.value)}
            className="border-input bg-background h-8 w-44 rounded-md border px-2 text-sm"
          />
        </label>
      ) : null}
      <textarea
        aria-label="Health note"
        rows={3}
        maxLength={EPISODE_NOTE_MAX}
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={placeholder}
        className="border-input bg-background w-full resize-y rounded-md border px-2 py-1.5 text-sm"
      />
      {mode.kind === "close" ? (
        <p className="text-muted-foreground text-xs">
          {task.status === "blocked"
            ? `Status goes back to ${STATUS_WORD[mode.status ?? (episode?.prior_status === "todo" ? "todo" : "in_progress")]}. `
            : ""}
          The at-risk flag comes off and the reminders stop.
        </p>
      ) : mode.kind === "open" || mode.kind === "level" ? (
        <p className="text-muted-foreground text-xs">
          {level === "blocked"
            ? "Status becomes Blocked until it is back on track."
            : task.status === "blocked"
              ? "Status goes back to what it was; the task stays flagged at risk."
              : "Status stays as it is; the task is flagged at risk."}{" "}
          If it isn&apos;t back on track by the date, everyone on the project is reminded.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={cn("text-xs tabular-nums", left < 40 ? "text-health-at-risk font-semibold" : "text-muted-foreground")}
          aria-live="polite"
        >
          {left} characters left
        </span>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" className="rounded-md" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </form>
  );
}
