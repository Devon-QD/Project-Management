"use client";

import { useEffect, useState } from "react";

import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { acquireLiveHold } from "@/components/live/live-hold";
import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { hasTimes } from "@/lib/schedule/part-day";
import { cn } from "@/lib/utils";
import { changeTaskDatesAction, type SuccessorShiftPreview } from "@/modules/tasks/actions";
import { SuccessorShiftPrompt } from "@/modules/tasks/dependency-ui";
import { useRecordTaskUndo } from "@/modules/tasks/task-undo";
import type { Task, TaskDateChangeSource } from "@/modules/tasks/store";

const fieldClass =
  "border-input bg-background h-8 rounded-md border px-2 text-sm";

type Props = {
  task: Task;
  source: TaskDateChangeSource;
  onSaved: (task: Task) => void;
  onCancel?: () => void;
  /** Saved and any successor-shift offer answered. */
  onDone?: () => void;
  /** Successors moved by the shift offer. */
  onSuccessorsMoved?: (tasks: Task[]) => void;
  /** Tighter layout for table cells / board cards. */
  compact?: boolean;
  /** Project setting Part-day scheduling (1.25): times and hour durations. */
  partDay?: boolean;
  /**
   * The project has a baseline, so a date change needs a reason (1.33).
   * False: the reason is optional. Left out: the field shows, and the
   * server says whether it is needed.
   */
  reasonRequired?: boolean;
};

/**
 * Start/due editor. Changing dates on a task that already has them asks for
 * a short reason (stored in task_date_changes + audit).
 */
export function TaskDateEditor({
  task,
  source,
  onSaved,
  onCancel,
  onDone,
  onSuccessorsMoved,
  compact,
  partDay,
  reasonRequired,
}: Props) {
  const [offer, setOffer] = useState<{ shifts: SuccessorShiftPreview[]; reason: string } | null>(null);
  const [start, setStart] = useState(task.start_date ?? "");
  const [due, setDue] = useState(task.end_date ?? "");
  // Part-day dates (1.25): shown when the project allows them or the task has times.
  const showTimes = Boolean(partDay) || hasTimes(task);
  const [startTime, setStartTime] = useState(task.start_time ?? "");
  const [endTime, setEndTime] = useState(task.end_time ?? "");
  const [duration, setDuration] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictTask, setConflictTask] = useState<Task | null>(null);
  const [expectedVersion] = useState(task.version);
  const [pending, run] = usePendingAction();
  const recordUndo = useRecordTaskUndo();

  useEffect(() => acquireLiveHold(), []);

  const locked = Boolean(task.date_locked);
  const timesChanged =
    showTimes &&
    ((startTime || null) !== (task.start_time ?? null) ||
      (endTime || null) !== (task.end_time ?? null) ||
      Boolean(duration.trim()));
  const changed = (start || null) !== task.start_date || (due || null) !== task.end_date || timesChanged;
  const hadDates = Boolean(task.start_date || task.end_date);
  // The field shows for any change to a dated task; it must be filled once
  // the project has a baseline (1.33).
  const showReason = changed && hadDates;
  const needsReason = showReason && reasonRequired !== false;

  function save() {
    if (needsReason && reasonRequired === true && !reason.trim()) {
      setError("Give a short reason for changing the dates.");
      return;
    }
    run(async () => {
      const res = await changeTaskDatesAction({
        taskId: task.id,
        version: expectedVersion,
        start_date: start || null,
        end_date: due || null,
        ...(showTimes
          ? {
              start_time: startTime || null,
              end_time: endTime || null,
              ...(duration.trim() ? { duration: duration.trim() } : {}),
            }
          : {}),
        reason,
        source,
      });
      if (!res.ok) {
        if (isConflictResult(res)) {
          setConflictOpen(true);
          if (res.task) setConflictTask(res.task);
          return;
        }
        setError(res.message ?? "Could not save dates.");
        if (res.task) onSaved(res.task);
        return;
      }
      setError(null);
      recordUndo({
        kind: "dates",
        label: `Dates · ${task.title}`,
        source,
        items: [
          {
            taskId: task.id,
            start_date: task.start_date,
            end_date: task.end_date,
            ...(showTimes ? { start_time: task.start_time ?? null, end_time: task.end_time ?? null } : {}),
          },
        ],
      });
      setDuration("");
      setStartTime(res.task.start_time ?? "");
      setEndTime(res.task.end_time ?? "");
      onSaved(res.task);
      // Automatic tasks that followed (each move is audited on the server).
      const followed = (res.rescheduled ?? []).filter((t) => t.id !== res.task.id);
      if (followed.length) onSuccessorsMoved?.(followed);
      if (res.successorShifts.length) {
        setOffer({ shifts: res.successorShifts, reason });
      } else {
        onDone?.();
      }
      setReason("");
    });
  }

  if (offer) {
    return (
      <SuccessorShiftPrompt
        taskId={task.id}
        shifts={offer.shifts}
        defaultReason={offer.reason}
        reasonRequired={reasonRequired !== false}
        onDone={(moved) => {
          if (moved.length) {
            const movedIds = new Set(moved.map((m) => m.id));
            recordUndo({
              kind: "dates",
              label: `Dates · ${moved.length} successor(s)`,
              source: "dependency",
              items: offer.shifts
                .filter((s) => movedIds.has(s.id))
                .map((s) => ({
                  taskId: s.id,
                  start_date: s.from.start,
                  end_date: s.from.end,
                })),
            });
            onSuccessorsMoved?.(moved);
          }
          setOffer(null);
          onDone?.();
        }}
      />
    );
  }

  if (locked) {
    return (
      <p className="text-muted-foreground text-xs">
        Dates are locked for this task.
      </p>
    );
  }

  return (
    <>
    <form
      className={cn("grid gap-2", compact ? "min-w-[15rem]" : "sm:grid-cols-2")}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground font-medium">Start</span>
        <input
          type="date"
          aria-label="Start date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          className={fieldClass}
          disabled={pending}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground font-medium">Due</span>
        <input
          type="date"
          aria-label="Due date"
          value={due}
          min={start || undefined}
          onChange={(e) => setDue(e.target.value)}
          className={fieldClass}
          disabled={pending}
        />
      </label>
      {showTimes ? (
        <>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground font-medium">Start time</span>
            <input
              type="time"
              aria-label="Start time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className={fieldClass}
              disabled={pending}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground font-medium">Finish time</span>
            <input
              type="time"
              aria-label="Finish time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className={fieldClass}
              disabled={pending || Boolean(duration.trim())}
            />
          </label>
          <label className={cn("flex flex-col gap-1 text-xs", !compact && "sm:col-span-2")}>
            <span className="text-muted-foreground font-medium">Duration (sets the finish)</span>
            <input
              type="text"
              aria-label="Duration"
              value={duration}
              maxLength={20}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="e.g. 4h or 1.5d"
              className={fieldClass}
              disabled={pending}
            />
            <span className="text-muted-foreground">
              Leave times empty for whole working days.
            </span>
          </label>
        </>
      ) : null}
      {showReason ? (
        <label className={cn("flex flex-col gap-1 text-xs", !compact && "sm:col-span-2")}>
          <span className="text-muted-foreground font-medium">
            {reasonRequired === false
              ? "Reason for change (optional until the first baseline)"
              : reasonRequired === true
                ? "Reason for change (required)"
                : "Reason for change"}
          </span>
          <input
            type="text"
            aria-label="Reason for date change"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Steel delivery slipped one week"
            className={fieldClass}
            disabled={pending}
            autoFocus={needsReason}
          />
        </label>
      ) : null}
      {error ? (
        <p role="alert" className={cn("text-destructive text-xs", !compact && "sm:col-span-2")}>
          {error}
        </p>
      ) : null}
      <div className={cn("flex gap-2", !compact && "sm:col-span-2")}>
        <Button
          type="submit"
          size="sm"
          className="rounded-md"
          disabled={pending || !changed}
        >
          {pending ? "Saving…" : "Save dates"}
        </Button>
        {onCancel ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            onClick={onCancel}
            disabled={pending}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
    <ConflictDialog
      open={conflictOpen}
      onOpenChange={setConflictOpen}
      entityLabel={task.title}
      onReload={() => {
        const latest = conflictTask ?? task;
        setStart(latest.start_date ?? "");
        setDue(latest.end_date ?? "");
        setStartTime(latest.start_time ?? "");
        setEndTime(latest.end_time ?? "");
        setDuration("");
        setReason("");
        setError(null);
        onSaved(latest);
      }}
    />
    </>
  );
}
