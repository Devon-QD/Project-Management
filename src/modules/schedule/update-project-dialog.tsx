"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePendingAction } from "@/hooks/use-pending-action";
import type { UpdateChange, UpdateCompleteRule, UpdateMode, UpdateSkip } from "@/lib/schedule/update-project";
import type { GridEditResult } from "@/modules/schedule/grid-actions";
import { setStatusDateAction, updateProjectAction } from "@/modules/schedule/update-project-actions";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const SHOWN = 200;

const dayLabel = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export type UpdateProjectApplied = {
  statusDate: string | null;
  /** The saved batch (absent when only the status date changed). */
  result?: GridEditResult;
  label?: string;
  rescheduled?: number;
};

/**
 * Status date and Update Project (1.35), as Microsoft Project's
 * Project › Update Project: update work as complete through a date, or
 * reschedule unfinished work to start after it. Shows every change before
 * saving; one Undo takes them all back.
 */
export function UpdateProjectDialog({
  open,
  onOpenChange,
  projectId,
  statusDate,
  today,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** The project's own status date; null = none set. */
  statusDate: string | null;
  today: string;
  onApplied: (done: UpdateProjectApplied) => void;
}) {
  const [pending, start] = usePendingAction();
  const [date, setDate] = useState(statusDate ?? today);
  const [mode, setMode] = useState<UpdateMode>("complete");
  const [complete, setComplete] = useState<UpdateCompleteRule>("proportional");
  const [preview, setPreview] = useState<{
    changes: UpdateChange[];
    skipped: UpdateSkip[];
    finish: { before: string | null; after: string | null };
    key: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDate(statusDate ?? today);
    setPreview(null);
    setError(null);
  }, [open, statusDate, today]);

  const key = `${date}|${mode}|${complete}`;
  const fresh = preview && preview.key === key ? preview : null;

  const run = () => {
    setError(null);
    start(async () => {
      const res = await updateProjectAction({ projectId, statusDate: date, mode, complete });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if ("changes" in res) setPreview({ changes: res.changes, skipped: res.skipped, finish: res.finish, key });
    });
  };

  const apply = () => {
    setError(null);
    start(async () => {
      const res = await updateProjectAction({ projectId, statusDate: date, mode, complete, apply: true });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (!("applied" in res)) return;
      if (!res.result.ok && !res.result.applied) {
        setError(res.result.message);
        return;
      }
      onApplied({ statusDate: res.statusDate, result: res.result, label: res.label });
      onOpenChange(false);
    });
  };

  const setOnly = (next: string | null) => {
    setError(null);
    start(async () => {
      const res = await setStatusDateAction({ projectId, date: next });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onApplied({ statusDate: res.statusDate, rescheduled: res.rescheduled });
      onOpenChange(false);
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        scrollable
        className="w-[min(46rem,100%)] max-w-none rounded-md sm:max-w-none"
        data-testid="update-project-dialog"
      >
        <DialogHeader>
          <DialogTitle>Update project</DialogTitle>
          <DialogDescription>
            Bring progress up to a status date, or move unfinished work after it. Editing tasks never does this on
            its own: work left moves only here. You see every task that will move before anything is saved, and
            one Undo takes them all back.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid gap-4 text-sm">
            <label className="grid gap-1 text-xs">
              Status date
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-8 w-44 rounded-md"
                data-testid="update-project-date"
              />
              <span className="text-muted-foreground">
                {statusDate
                  ? `The project's status date is ${statusDate}. Progress, earned value and the report measure to it.`
                  : "No status date is set: today is used. Setting one keeps progress, earned value and the report measured to it."}
              </span>
            </label>
            <fieldset className="grid gap-2">
              <legend className="sr-only">What to update</legend>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  name="update-mode"
                  className="mt-1"
                  checked={mode === "complete"}
                  onChange={() => setMode("complete")}
                  data-testid="update-project-mode-complete"
                />
                <span>
                  Update work as complete through the status date
                  <span className="mt-1 grid gap-1 text-xs">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="update-complete"
                        disabled={mode !== "complete"}
                        checked={complete === "proportional"}
                        onChange={() => setComplete("proportional")}
                        data-testid="update-project-proportional"
                      />
                      Set 0% – 100% complete (the share of working days due)
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="update-complete"
                        disabled={mode !== "complete"}
                        checked={complete === "binary"}
                        onChange={() => setComplete("binary")}
                        data-testid="update-project-binary"
                      />
                      Set 0% or 100% complete only (tasks due to finish)
                    </label>
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  name="update-mode"
                  className="mt-1"
                  checked={mode === "reschedule"}
                  onChange={() => setMode("reschedule")}
                  data-testid="update-project-mode-reschedule"
                />
                <span>
                  Reschedule unfinished work to start after the status date
                  <span className="text-muted-foreground block text-xs">
                    A task behind splits where its work stopped; one that should have started moves. An automatic
                    task under way finishes its work left after the status date; one that hasn&apos;t started gets
                    &ldquo;Start no earlier than&rdquo; the next working day. Tasks linked after them follow.
                  </span>
                </span>
              </label>
            </fieldset>
            {fresh ? <UpdatePreview changes={fresh.changes} skipped={fresh.skipped} finish={fresh.finish} /> : null}
          </div>
          {error ? (
            <p className="text-destructive text-sm" role="alert" data-testid="update-project-error">
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter className="static rounded-b-md">
          {statusDate ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-md sm:mr-auto"
              disabled={pending}
              onClick={() => setOnly(null)}
              data-testid="update-project-clear"
            >
              Clear status date
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            disabled={pending || !date || date === statusDate}
            onClick={() => setOnly(date)}
            data-testid="update-project-set-date"
          >
            Set status date only
          </Button>
          {fresh ? (
            <Button
              type="button"
              size="sm"
              className="rounded-md"
              disabled={pending || !fresh.changes.length}
              onClick={apply}
              data-testid="update-project-apply"
            >
              {pending ? "Saving…" : `Apply ${plural(fresh.changes.length, "change")}`}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="rounded-md"
              disabled={pending || !date}
              onClick={run}
              data-testid="update-project-preview"
            >
              {pending ? "Working it out…" : "Preview"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UpdatePreview({
  changes,
  skipped,
  finish,
}: {
  changes: UpdateChange[];
  skipped: UpdateSkip[];
  finish: { before: string | null; after: string | null };
}) {
  const follow = changes.filter((c) => c.follows).length;
  const edited = changes.length - follow;
  const finishMoves = finish.before && finish.after && finish.before !== finish.after;
  return (
    <div className="grid gap-2" data-testid="update-project-preview-list">
      <p className="text-sm" data-testid="update-project-summary">
        {changes.length
          ? `${plural(edited, "task")} updated${follow ? `, ${plural(follow, "more task")} moved by scheduling` : ""}.`
          : "Nothing to update for this date."}
        {skipped.length ? ` ${plural(skipped.length, "task")} left for you to decide.` : ""}
      </p>
      {finish.before || finish.after ? (
        <p
          className={finishMoves ? "text-health-delayed text-sm font-semibold" : "text-muted-foreground text-xs"}
          data-testid="update-project-finish"
        >
          {finishMoves
            ? `Project finish moves from ${dayLabel(finish.before!)} to ${dayLabel(finish.after!)}.`
            : `Project finish stays ${dayLabel((finish.after ?? finish.before)!)}.`}
        </p>
      ) : null}
      {changes.length ? (
        <ul className="max-h-64 overflow-auto border text-xs">
          {changes.slice(0, SHOWN).map((c) => (
            <li
              key={c.taskId}
              className="flex gap-3 border-b px-2 py-1 last:border-b-0"
              data-update-change={c.taskId}
              data-update-follows={c.follows ? "" : undefined}
            >
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              <span className="text-muted-foreground shrink-0">{c.what}</span>
            </li>
          ))}
          {changes.length > SHOWN ? (
            <li className="text-muted-foreground px-2 py-1">and {changes.length - SHOWN} more</li>
          ) : null}
        </ul>
      ) : null}
      {skipped.length ? (
        <ul className="grid gap-1 border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          {skipped.slice(0, 20).map((s) => (
            <li key={s.taskId} data-update-skip={s.taskId}>
              <strong>{s.title}</strong>: {s.why}
            </li>
          ))}
          {skipped.length > 20 ? <li>and {skipped.length - 20} more</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
