"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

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
import { formatDayMonth, formatMoney } from "@/lib/format";
import {
  RECOVER_MAX_DAYS,
  RECOVER_MAX_OVERTIME_PER_DAY,
  type RecoverResult,
} from "@/lib/schedule/recover-finish";
import { recoverFinishAction } from "@/modules/schedule/recover-actions";
import { RESOURCES_CHANGED_EVENT, WHATIF_REFRESH_EVENT, showWhatIfOnGantt } from "@/modules/schedule/resource-events";
import {
  discardWhatIfAction,
  getWhatIfAction,
  promoteWhatIfAction,
} from "@/modules/schedule/scenario-actions";

/** The audited reason on each applied change, before the task's own words. */
const APPLY_REASON = "Recover the finish";

type Preview = {
  result: RecoverResult;
  scenarioId: string | null;
  canApply: boolean;
  replaced: number;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const fmtH = (n: number) => String(Math.round(n * 10) / 10);

function tellGantt(projectId: string) {
  window.dispatchEvent(new CustomEvent(WHATIF_REFRESH_EVENT, { detail: { projectId } }));
}

/**
 * Recover the finish: ask for working days back, see the overtime it takes
 * on the critical path (cheapest first, within each resource's caps) and
 * what it adds in TT$, shown on the Gantt as a what-if overlay. Apply saves
 * every change with its reason (date history and audit log); Discard
 * leaves the schedule as it was.
 */
export function RecoverFinishDialog({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
}) {
  const router = useRouter();
  const [pending, start] = usePendingAction();
  const [days, setDays] = useState("5");
  const [perDay, setPerDay] = useState(String(RECOVER_MAX_OVERTIME_PER_DAY));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overlayCount, setOverlayCount] = useState(0);
  const [applying, setApplying] = useState(false);

  // An earlier what-if overlay is replaced by the plan: say so up front.
  useEffect(() => {
    if (!open || preview) return;
    let cancelled = false;
    void getWhatIfAction({ projectId })
      .then((view) => {
        if (!cancelled) setOverlayCount(view?.overlay.filter((o) => o.wouldMove).length ?? 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, preview, projectId]);

  const run = () => {
    setError(null);
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > RECOVER_MAX_DAYS) {
      setError(`Ask for a whole number of working days, 1 to ${RECOVER_MAX_DAYS}.`);
      return;
    }
    const limit = perDay.trim() === "" ? null : Number(perDay);
    if (limit != null && (!Number.isFinite(limit) || limit <= 0 || limit > 12)) {
      setError("Overtime a day must be more than 0 and no more than 12 hours.");
      return;
    }
    start(async () => {
      const res = await recoverFinishAction({ projectId, days: n, maxOvertimePerDay: limit });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPreview({ result: res.result, scenarioId: res.scenarioId, canApply: res.canApply, replaced: res.replaced });
      if (res.scenarioId) tellGantt(projectId);
    });
  };

  const apply = () => {
    if (!preview?.scenarioId) return;
    const reasons = Object.fromEntries([
      ...preview.result.moves.map((m) => [m.taskId, m.reason] as const),
      ...preview.result.changes.map((c) => [c.taskId, c.reason] as const),
    ]);
    setApplying(true);
    start(async () => {
      const res = await promoteWhatIfAction({ scenarioId: preview.scenarioId!, reason: APPLY_REASON, reasons });
      setApplying(false);
      if (!res.ok) {
        if (res.error === "not_found") {
          toast.error("This plan was discarded elsewhere. Work it out again.");
          setPreview(null);
          tellGantt(projectId);
        } else {
          toast.error(res.error);
        }
        return;
      }
      if (res.errors.length) {
        toast.warning(
          `Changed ${plural(res.promoted, "task")}. ${plural(res.errors.length, "task")} could not change: ${res.errors[0]}`
        );
      } else {
        toast.success(
          `Changed ${plural(res.promoted, "task")}. Each change is in the task's history and the audit log.`
        );
      }
      setPreview(null);
      tellGantt(projectId);
      window.dispatchEvent(new CustomEvent(RESOURCES_CHANGED_EVENT, { detail: { projectId } }));
      router.refresh();
      onOpenChange(false);
    });
  };

  const discard = () => {
    start(async () => {
      if (preview?.scenarioId) {
        await discardWhatIfAction(preview.scenarioId);
        tellGantt(projectId);
      }
      setPreview(null);
    });
  };

  const result = preview?.result ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        scrollable
        className="w-[min(52rem,100%)] max-w-none rounded-md sm:max-w-none"
        data-testid="recover-dialog"
      >
        <DialogHeader>
          <DialogTitle>Recover the finish</DialogTitle>
          <DialogDescription>
            {result
              ? preview?.scenarioId
                ? "Shown on the Gantt as a what-if overlay. Nothing is saved until you apply."
                : "Nothing has been saved."
              : "Bring the finish back with overtime on the critical path, cheapest first. You see every change and what it costs before anything is saved."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {result ? (
            <RecoverPreview preview={preview!} />
          ) : (
            <div className="grid gap-4 text-sm">
              <div className="flex flex-wrap items-end gap-4">
                <label className="grid gap-1 text-xs">
                  Working days to bring back
                  <Input
                    type="number"
                    min={1}
                    max={RECOVER_MAX_DAYS}
                    step={1}
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        run();
                      }
                    }}
                    className="h-8 w-28 rounded-md"
                    data-testid="recover-days"
                  />
                </label>
                <label className="grid gap-1 text-xs">
                  Most overtime a day (h, per person)
                  <Input
                    type="number"
                    min={0.5}
                    max={12}
                    step="any"
                    value={perDay}
                    onChange={(e) => setPerDay(e.target.value)}
                    className="h-8 w-28 rounded-md"
                    data-testid="recover-per-day"
                  />
                </label>
              </div>
              <ul className="text-muted-foreground grid gap-1 text-xs">
                <li>
                  Overtime goes on critical tasks, the cheapest extra cost per day first. Overtime costs each
                  resource&apos;s overtime rate in force that day, or 1.5 × the standard rate when none is set.
                </li>
                <li>Each resource&apos;s overtime cap a week is kept.</li>
                <li>
                  Never changed: tasks under way or finished, locked dates, &ldquo;must finish on&rdquo; dates,
                  milestones, tasks with nobody on them and tasks whose duration comes from their quantity.
                </li>
                <li>Tasks that follow a shorter task move earlier with it, keeping their length.</li>
              </ul>
              {overlayCount ? (
                <p
                  className="border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
                  role="note"
                >
                  The Gantt has a what-if overlay on {plural(overlayCount, "task")}. The plan replaces it.
                </p>
              ) : null}
            </div>
          )}
          {error ? (
            <p className="text-destructive text-sm" role="alert" data-testid="recover-error">
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter className="static rounded-b-md">
          {result ? (
            <>
              <Button
                type="button"
                size="sm"
                variant={preview?.scenarioId ? "outline" : "ghost"}
                className="rounded-md sm:mr-auto"
                disabled={pending}
                onClick={discard}
                data-testid={preview?.scenarioId ? "recover-discard" : "recover-back"}
                title={preview?.scenarioId ? "Remove the plan from the Gantt and go back" : undefined}
              >
                {preview?.scenarioId ? "Discard" : "Change days"}
              </Button>
              {preview?.scenarioId ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-md"
                    disabled={pending}
                    onClick={() => {
                      onOpenChange(false);
                      showWhatIfOnGantt(projectId);
                    }}
                    data-testid="recover-show-gantt"
                  >
                    Look at the Gantt
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="rounded-md"
                    disabled={pending || !preview.canApply}
                    onClick={apply}
                    data-testid="recover-apply"
                  >
                    {applying ? "Applying…" : `Apply ${plural(preview.result.changes.length, "overtime change")}`}
                  </Button>
                </>
              ) : null}
            </>
          ) : (
            <Button type="button" size="sm" className="rounded-md" disabled={pending} onClick={run} data-testid="recover-run">
              {pending ? "Working it out…" : "Find overtime"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecoverPreview({ preview }: { preview: Preview }) {
  const r = preview.result;
  const follows = r.moves.filter((m) => m.kind === "follows");
  return (
    <div className="grid gap-3 text-sm" data-testid="recover-preview">
      <p data-testid="recover-summary">
        {r.gained ? (
          <>
            Finish {formatDayMonth(r.finish.before)} → <strong>{formatDayMonth(r.finish.after)}</strong>:{" "}
            {r.gained === r.asked ? plural(r.gained, "working day") : `${r.gained} of ${plural(r.asked, "working day")}`}{" "}
            back for <strong data-testid="recover-added-cost">{formatMoney(r.addedCost)}</strong> more (
            {fmtH(r.addedHours)} h overtime).
          </>
        ) : (
          <>No working days can come back with overtime.</>
        )}
      </p>
      {r.shortfall ? (
        <p
          className="border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
          role="note"
          data-testid="recover-shortfall"
        >
          {r.shortfall}
        </p>
      ) : null}
      {preview.replaced ? (
        <p className="text-muted-foreground text-xs">
          The earlier what-if overlay ({plural(preview.replaced, "task")}) was replaced.
        </p>
      ) : null}
      {!preview.canApply && r.changes.length ? (
        <p className="bg-muted border p-2 text-xs" role="note">
          You can see what overtime would do. Applying it needs permission to manage the schedule.
        </p>
      ) : null}
      {r.changes.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs" data-testid="recover-changes">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-2 font-medium">Task</th>
                <th className="py-1 pr-2 font-medium">Overtime</th>
                <th className="py-1 pr-2 text-right font-medium">Shorter by</th>
                <th className="py-1 pr-2 font-medium">New dates</th>
                <th className="py-1 text-right font-medium">Added cost</th>
              </tr>
            </thead>
            <tbody>
              {r.changes.map((c) => (
                <tr key={c.taskId} className="border-t align-top" data-recover-task={c.taskId}>
                  <td className="py-1 pr-2 font-medium">{c.title}</td>
                  <td className="py-1 pr-2">
                    {c.overtime.map((o) => (
                      <span key={o.assignmentId} className="block">
                        {o.resourceName} +{fmtH(o.after - o.before)} h
                      </span>
                    ))}
                  </td>
                  <td className="py-1 pr-2 text-right tabular-nums">{plural(c.shorterBy, "working day")}</td>
                  <td className="py-1 pr-2 whitespace-nowrap">
                    {formatDayMonth(c.to.start, false)} – {formatDayMonth(c.to.finish)}
                  </td>
                  <td className="py-1 text-right tabular-nums" data-recover-cost={c.addedCost}>
                    {formatMoney(c.addedCost)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t font-medium">
                <td className="py-1 pr-2" colSpan={4}>
                  Total
                </td>
                <td className="py-1 text-right tabular-nums">{formatMoney(r.addedCost)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : null}
      {follows.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer">
            {plural(follows.length, "task")} after them {follows.length === 1 ? "moves" : "move"} earlier
          </summary>
          <ul className="mt-1 grid gap-0.5 pl-4">
            {follows.map((m) => (
              <li key={m.taskId}>
                {m.title}: {formatDayMonth(m.from.start, false)} → {formatDayMonth(m.to.start)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {r.blocked.length ? (
        <details className="text-xs" data-testid="recover-blocked">
          <summary className="cursor-pointer">
            {plural(r.blocked.length, "critical task")} could not take overtime
          </summary>
          <ul className="mt-1 grid gap-0.5 pl-4">
            {r.blocked.map((b) => (
              <li key={`${b.taskId}:${b.reason}`}>
                {b.title}: {b.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
