"use client";

/**
 * The task drawer's "Split" block: the task's pieces and pauses, with
 * "Add a pause", "Join", a pause's reason, "Reschedule remaining work" and
 * "Remove all pauses". Every change goes through `editTaskSegmentsAction`
 * (schedule.edit, audited); lib/schedule/segments.ts has the maths.
 */
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePendingAction } from "@/hooks/use-pending-action";
import { pauseLabel, rangeLabel, type TaskSegment } from "@/lib/schedule/segments";
import { RESOURCES_CHANGED_EVENT } from "@/modules/schedule/resource-events";
import {
  editTaskSegmentsAction,
  getTaskSegmentsAction,
  type SegmentOp,
  type TaskSegmentsView,
} from "@/modules/schedule/segment-actions";
import type { SuccessorShiftPreview } from "@/modules/tasks/actions";
import { SuccessorShiftPrompt } from "@/modules/tasks/dependency-ui";
import type { Task } from "@/modules/tasks/store";

type Props = {
  task: Task;
  /** The drawer's own edit rights (the server checks schedule.edit too). */
  canEdit: boolean;
  onSaved: (task: Task) => void;
  onSuccessorsMoved?: (tasks: Task[]) => void;
  /** The pieces whenever they load or change (the drawer's effort maths). */
  onSegments?: (segments: TaskSegment[]) => void;
};

function pieceWords(p: TaskSegment, i: number) {
  return `Piece ${i + 1}: ${rangeLabel(p.start, p.finish)}`;
}

export function TaskSplitEditor({
  task,
  canEdit,
  onSaved,
  onSuccessorsMoved,
  onSegments,
}: Props) {
  const [view, setView] = useState<TaskSegmentsView | null>(null);
  const [from, setFrom] = useState("");
  const [days, setDays] = useState("1");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [offer, setOffer] = useState<{ shifts: SuccessorShiftPreview[]; reason: string } | null>(
    null
  );
  const [pending, run] = usePendingAction();

  // Reload when the task changes (a date edit, a Gantt drag, another session).
  useEffect(() => {
    let live = true;
    void getTaskSegmentsAction(task.id).then((v) => {
      if (!live) return;
      setView(v);
      onSegments?.(v?.segments ?? []);
    });
    return () => {
      live = false;
    };
    // onSegments is the drawer's state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, task.version]);

  if (task.milestone || !task.start_date || !task.end_date) return null;
  const split = (view?.segments.length ?? 0) >= 2;
  const editable = canEdit && (view?.canEdit ?? false) && !task.date_locked;
  if (!split && !editable) return null;

  const behind =
    !!view &&
    task.start_date <= view.statusDate &&
    task.progress < 100 &&
    task.status !== "done";

  function apply(op: SegmentOp, words: string) {
    setError(null);
    run(async () => {
      const res = await editTaskSegmentsAction({ taskId: task.id, version: task.version, op });
      if (!res.ok) {
        setError(res.error);
        if (res.task) onSaved(res.task);
        return;
      }
      setView(res.view);
      onSegments?.(res.view.segments);
      onSaved(res.task);
      setReason("");
      window.dispatchEvent(
        new CustomEvent(RESOURCES_CHANGED_EVENT, { detail: { projectId: task.project_id } })
      );
      if (res.successorShifts.length) setOffer({ shifts: res.successorShifts, reason: words });
    });
  }

  return (
    <div className="space-y-2" id="task-split" data-testid="task-split">
      <h4 className="text-muted-foreground text-xs font-semibold uppercase">Split</h4>
      {split && view ? (
        <>
          <p className="text-xs" data-testid="task-split-summary">
            {view.workDays} working day{view.workDays === 1 ? "" : "s"} of work in{" "}
            {view.segments.length} pieces.
          </p>
          <ol className="space-y-1 text-xs">
            {view.segments.map((p, i) => {
              const gap = i > 0 ? view.gaps.find((g) => g.index === i) : undefined;
              return (
                <li key={`${p.start}-${i}`} className="space-y-1">
                  {gap ? (
                    <div
                      className="border-foreground/40 text-muted-foreground flex flex-wrap items-center gap-2 border-l-2 border-dotted pl-2"
                      data-testid={`task-split-pause-${i}`}
                    >
                      <span>
                        {pauseLabel({ ...gap, reason: null })} · {gap.days} working day
                        {gap.days === 1 ? "" : "s"}
                        {gap.source === "leveling" ? " · by levelling" : ""}
                      </span>
                      {editable ? (
                        <>
                          <Input
                            aria-label={`Why the task paused before piece ${i + 1}`}
                            placeholder="Why it paused"
                            className="h-7 w-44 rounded-md text-xs"
                            key={`${task.version}-${i}-${gap.reason ?? ""}`}
                            defaultValue={gap.reason ?? ""}
                            maxLength={300}
                            disabled={pending}
                            onBlur={(e) => {
                              const next = e.target.value.trim();
                              if (next === (gap.reason ?? "")) return;
                              apply({ kind: "reason", index: i, reason: next || null }, "Pause reason changed");
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 rounded-md text-xs"
                            disabled={pending}
                            data-testid={`task-split-join-${i}`}
                            onClick={() => apply({ kind: "join", index: i }, "Pieces joined")}
                          >
                            Join
                          </Button>
                        </>
                      ) : gap.reason ? (
                        <span className="text-foreground italic">“{gap.reason}”</span>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="font-medium">{pieceWords(p, i)}</div>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p className="text-muted-foreground text-xs">
          Not split. Add a pause to stop work for a few days; the work after it moves later.
        </p>
      )}

      {editable ? (
        <form
          className="grid grid-cols-[1fr_5rem] gap-2 text-xs sm:grid-cols-[9rem_5rem_1fr]"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(days);
            if (!from) {
              setError("Pick the first day of the pause.");
              return;
            }
            if (!Number.isInteger(n) || n < 1) {
              setError("A pause is at least one working day.");
              return;
            }
            apply(
              { kind: "pause", from, days: n, reason: reason.trim() || null },
              reason.trim() || "Task paused"
            );
          }}
        >
          <label className="grid gap-1">
            <span className="text-muted-foreground font-semibold uppercase">Pause from</span>
            <Input
              type="date"
              aria-label="Pause from"
              className="h-8 rounded-md"
              min={task.start_date}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            <span className="text-muted-foreground font-semibold uppercase">Working days</span>
            <Input
              type="number"
              aria-label="Working days paused"
              className="h-8 rounded-md"
              min={1}
              max={500}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </label>
          <label className="col-span-2 grid gap-1 sm:col-span-1">
            <span className="text-muted-foreground font-semibold uppercase">Reason</span>
            <Input
              aria-label="Pause reason"
              placeholder="Rain, crane away, waiting on steel…"
              className="h-8 rounded-md"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="col-span-2 flex flex-wrap gap-2 sm:col-span-3">
            <Button type="submit" size="sm" variant="outline" className="rounded-md" disabled={pending}>
              Add a pause
            </Button>
            {behind ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                disabled={pending}
                data-testid="task-split-reschedule"
                title={`The work not done by ${view ? rangeLabel(view.statusDate, view.statusDate) : "today"} becomes a new piece after it`}
                onClick={() =>
                  apply(
                    { kind: "reschedule", reason: reason.trim() || null },
                    "Remaining work rescheduled"
                  )
                }
              >
                Reschedule remaining work
              </Button>
            ) : null}
            {split ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="rounded-md"
                disabled={pending}
                onClick={() => apply({ kind: "unsplit" }, "Split removed")}
              >
                Remove all pauses
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      {offer ? (
        <SuccessorShiftPrompt
          taskId={task.id}
          shifts={offer.shifts}
          defaultReason={offer.reason}
          onDone={(moved) => {
            setOffer(null);
            if (moved.length) onSuccessorsMoved?.(moved);
          }}
        />
      ) : null}
    </div>
  );
}
