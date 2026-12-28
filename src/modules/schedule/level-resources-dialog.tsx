"use client";

import { useEffect, useMemo, useState } from "react";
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
import { formatDateRange, formatDayMonth } from "@/lib/format";
import {
  finishChangeLabel,
  LEVEL_BASES,
  LEVEL_BASIS_HINT,
  LEVEL_BASIS_LABEL,
  LEVEL_MODE_HINT,
  LEVEL_MODE_LABEL,
  LEVEL_MODES,
  LEVEL_SPLIT_MAX_SPLITS,
  LEVEL_SPLIT_MIN_PIECE_DAYS,
  type LevelBasis,
  type LevelMode,
  type LevelResult,
  type LevelSpan,
} from "@/lib/schedule/leveling";
import {
  LEVEL_ORDER_HINT,
  LEVEL_ORDER_LABEL,
  LEVEL_ORDERS,
  type LevelOrder,
} from "@/lib/schedule/level-priority";
import { loadPercent, type ResourcePeak } from "@/lib/schedule/overallocation";
import { cn } from "@/lib/utils";
import { clearLevellingAction, levelDefaultsAction, levelProjectAction } from "@/modules/schedule/actions";
import type { ScheduleResource } from "@/modules/schedule/import/store";
import {
  RESOURCES_CHANGED_EVENT,
  WHATIF_REFRESH_EVENT, showWhatIfOnGantt } from "@/modules/schedule/resource-events";
import {
  discardWhatIfAction,
  getWhatIfAction,
  promoteWhatIfAction,
} from "@/modules/schedule/scenario-actions";

/** The audited reason on each applied move, before the move's own words. */
const APPLY_REASON = "Resource levelling";
/** The same for Clear levelling (1.41). */
const CLEAR_REASON = "Clear levelling";

type Preview = {
  result: LevelResult;
  scenarioId: string | null;
  canApply: boolean;
  replaced: number;
  /** "clear": Clear levelling's preview (1.41). */
  kind?: "level" | "clear";
  /** Clear levelling: automatic tasks whose levelling delay goes. */
  cleared?: number;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A whole number typed in a box, kept within [min, max]; blank or junk = `fallback`. */
function wholeIn(raw: string, min: number, max: number, fallback: number): number {
  const n = Math.trunc(Number(raw));
  return Number.isFinite(n) && raw.trim() !== "" ? Math.min(max, Math.max(min, n)) : fallback;
}

function tellGantt(projectId: string) {
  window.dispatchEvent(new CustomEvent(WHATIF_REFRESH_EVENT, { detail: { projectId } }));
}

/**
 * Level resources: choose how, preview the moves on the Gantt (what-if
 * overlay), then Apply (audited date change per task) or Discard.
 *
 * Kept outside the Resources drawer so a preview survives the drawer closing;
 * `preview` lives in the drawer's parent state via `onPreviewChange`.
 */
export function LevelResourcesDialog({
  open,
  onOpenChange,
  projectId,
  resources,
  peaks,
  canApply,
  preview,
  onPreviewChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** Work resources on this project. */
  resources: ScheduleResource[];
  peaks: Map<string, ResourcePeak>;
  /** schedule.manage: Apply / Discard. */
  canApply: boolean;
  preview: Preview | null;
  onPreviewChange: (preview: Preview | null) => void;
}) {
  const router = useRouter();
  const [pending, start] = usePendingAction();
  const [mode, setMode] = useState<LevelMode>("within_float");
  const [order, setOrder] = useState<LevelOrder>("standard");
  // Day by day, or hour by hour (1.42): hour on a project with part-day tasks.
  const [basis, setBasis] = useState<LevelBasis>("day");
  const [basisTouched, setBasisTouched] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [scope, setScope] = useState<"all" | "some">("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [overlayCount, setOverlayCount] = useState(0);
  // Let levelling split tasks (off by default), with its limits.
  const [split, setSplit] = useState(false);
  const [minPiece, setMinPiece] = useState(String(LEVEL_SPLIT_MIN_PIECE_DAYS));
  const [maxSplits, setMaxSplits] = useState(String(LEVEL_SPLIT_MAX_SPLITS));

  const work = useMemo(
    () =>
      resources
        .filter((r) => r.type === "work")
        .sort(
          (a, b) =>
            (peaks.get(b.id)?.peak ?? 0) - (peaks.get(a.id)?.peak ?? 0) ||
            a.name.localeCompare(b.name)
        ),
    [resources, peaks]
  );

  useEffect(() => {
    if (!open || basisTouched) return;
    let cancelled = false;
    void levelDefaultsAction({ projectId })
      .then((d) => {
        if (!cancelled) setBasis(d.basis);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, projectId, basisTouched]);

  // An earlier what-if overlay is replaced by the preview: say so up front.
  useEffect(() => {
    if (!open || preview) return;
    let cancelled = false;
    void getWhatIfAction({ projectId })
      .then((view) => {
        if (cancelled) return;
        setOverlayCount(view?.overlay.filter((o) => o.wouldMove).length ?? 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, preview, projectId]);

  const runPreview = () => {
    setError(null);
    if (scope === "some" && picked.size === 0) {
      setError("Pick at least one resource, or level all of them.");
      return;
    }
    start(async () => {
      const res = await levelProjectAction({
        projectId,
        mode,
        from: from || null,
        to: to || null,
        resourceIds: scope === "some" ? [...picked] : null,
        split,
        minPieceDays: split ? wholeIn(minPiece, 1, 60, LEVEL_SPLIT_MIN_PIECE_DAYS) : null,
        maxSplits: split ? wholeIn(maxSplits, 1, 10, LEVEL_SPLIT_MAX_SPLITS) : null,
        order,
        basis,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onPreviewChange({
        result: res.result,
        scenarioId: res.scenarioId,
        canApply: res.canApply,
        replaced: res.replaced,
      });
      if (res.scenarioId) tellGantt(projectId);
    });
  };

  const runClear = () => {
    setError(null);
    start(async () => {
      const res = await clearLevellingAction({ projectId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onPreviewChange({
        result: res.result,
        scenarioId: res.scenarioId,
        canApply: res.canApply,
        replaced: res.replaced,
        kind: "clear",
        cleared: res.cleared ?? 0,
      });
      if (res.scenarioId) tellGantt(projectId);
    });
  };

  const apply = () => {
    if (!preview?.scenarioId) return;
    const reasons = Object.fromEntries(preview.result.moves.map((m) => [m.taskId, m.reason]));
    start(async () => {
      const res = await promoteWhatIfAction({
        scenarioId: preview.scenarioId!,
        reason: preview.kind === "clear" ? CLEAR_REASON : APPLY_REASON,
        reasons,
      });
      if (!res.ok) {
        if (res.error === "not_found") {
          toast.error("This preview was discarded elsewhere. Preview again.");
          onPreviewChange(null);
          tellGantt(projectId);
        } else {
          toast.error(res.error);
        }
        return;
      }
      if (res.errors.length) {
        toast.warning(
          `Moved ${plural(res.promoted, "task")}. ${plural(res.errors.length, "task")} could not move: ${res.errors[0]}`
        );
      } else {
        toast.success(
          `Moved ${plural(res.promoted, "task")}. Each move is in the task's date history and the audit log.`
        );
      }
      onPreviewChange(null);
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
      onPreviewChange(null);
    });
  };

  const result = preview?.result ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        scrollable
        className="w-[min(52rem,100%)] max-w-none rounded-md sm:max-w-none"
        data-testid="level-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {result ? (preview?.kind === "clear" ? "Clear levelling preview" : "Levelling preview") : "Level resources"}
          </DialogTitle>
          <DialogDescription>
            {result
              ? preview?.scenarioId
                ? "Shown on the Gantt as a what-if overlay. Nothing is saved until you apply."
                : "Nothing has been saved."
              : "Delay (or pause) tasks so nobody is booked for more than they can do. You see every move, and why, before anything is saved."}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {result ? (
            <PreviewBody preview={preview!} />
          ) : (
            <div className="grid gap-4 text-sm">
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">How far can tasks move?</legend>
                {LEVEL_MODES.map((m) => (
                  <label
                    key={m}
                    className={cn(
                      "flex cursor-pointer gap-2 rounded-md border p-2",
                      mode === m ? "border-primary bg-primary/10" : "hover:bg-muted"
                    )}
                  >
                    <input
                      type="radio"
                      name="level-mode"
                      value={m}
                      checked={mode === m}
                      onChange={() => setMode(m)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium">{LEVEL_MODE_LABEL[m]}</span>
                      <span className="text-muted-foreground block text-xs">{LEVEL_MODE_HINT[m]}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              <fieldset className="grid gap-2" data-testid="level-basis">
                <legend className="mb-1 font-medium">Look for over-allocations</legend>
                <div className="flex flex-wrap gap-3">
                  {LEVEL_BASES.map((b) => (
                    <label key={b} className="flex items-center gap-2" title={LEVEL_BASIS_HINT[b]}>
                      <input
                        type="radio"
                        name="level-basis"
                        value={b}
                        checked={basis === b}
                        onChange={() => {
                          setBasis(b);
                          setBasisTouched(true);
                        }}
                      />
                      {LEVEL_BASIS_LABEL[b]}
                    </label>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">{LEVEL_BASIS_HINT[basis]}</p>
              </fieldset>

              <fieldset className="grid gap-2" data-testid="level-order">
                <legend className="mb-1 font-medium">Which tasks wait first?</legend>
                <div className="flex flex-wrap gap-3">
                  {LEVEL_ORDERS.map((o) => (
                    <label key={o} className="flex items-center gap-2" title={LEVEL_ORDER_HINT[o]}>
                      <input
                        type="radio"
                        name="level-order"
                        value={o}
                        checked={order === o}
                        onChange={() => setOrder(o)}
                      />
                      {LEVEL_ORDER_LABEL[o]}
                    </label>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">
                  {LEVEL_ORDER_HINT[order]} Set a task&rsquo;s levelling priority (0–1000) in its panel; 1000
                  means levelling never moves it.
                </p>
              </fieldset>

              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">Which dates?</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="grid gap-1 text-xs">
                    From
                    <Input
                      type="date"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                      className="h-8 w-40 rounded-md"
                      aria-label="Level from"
                    />
                  </label>
                  <label className="grid gap-1 text-xs">
                    To
                    <Input
                      type="date"
                      value={to}
                      min={from || undefined}
                      onChange={(e) => setTo(e.target.value)}
                      className="h-8 w-40 rounded-md"
                      aria-label="Level to"
                    />
                  </label>
                </div>
                <p className="text-muted-foreground text-xs">
                  Only tasks that start between these dates are moved. Leave both empty for the whole programme.
                </p>
              </fieldset>

              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">Which resources?</legend>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="level-scope"
                      checked={scope === "all"}
                      onChange={() => setScope("all")}
                    />
                    All resources
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="level-scope"
                      checked={scope === "some"}
                      onChange={() => setScope("some")}
                    />
                    Only the ones I pick
                  </label>
                </div>
                {scope === "some" ? (
                  <ul className="grid max-h-48 gap-1 overflow-y-auto border p-2" aria-label="Resources to level">
                    {work.map((r) => {
                      const peak = peaks.get(r.id);
                      return (
                        <li key={r.id}>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={picked.has(r.id)}
                              onChange={(e) =>
                                setPicked((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(r.id);
                                  else next.delete(r.id);
                                  return next;
                                })
                              }
                            />
                            <span className="font-medium">{r.name}</span>
                            {peak ? (
                              <span
                                className={cn(
                                  "text-xs tabular-nums",
                                  peak.overDays ? "text-red-700 dark:text-red-400" : "text-muted-foreground"
                                )}
                              >
                                peak {loadPercent(peak.peak)}
                                {peak.overDays ? ` · over on ${plural(peak.overDays, "day")}` : ""}
                                {peak.overtimeCap ? ` · ${peak.overtimeCap}` : ""}
                              </span>
                            ) : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </fieldset>

              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">Splitting</legend>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={split}
                    onChange={(e) => setSplit(e.target.checked)}
                    className="mt-0.5"
                    data-testid="level-split"
                  />
                  <span>
                    <span className="font-medium">Let levelling split tasks</span>
                    <span className="text-muted-foreground block text-xs">
                      When someone is busy partway through a task, pause the task on those days instead of
                      delaying all of it, if that finishes it sooner. Work up to today is never paused.
                    </span>
                  </span>
                </label>
                {split ? (
                  <div className="flex flex-wrap items-end gap-3 pl-6">
                    <label className="grid gap-1 text-xs">
                      Shortest piece (working days)
                      <Input
                        type="number"
                        min={1}
                        max={60}
                        value={minPiece}
                        onChange={(e) => setMinPiece(e.target.value)}
                        className="h-8 w-24 rounded-md"
                        aria-label="Shortest piece in working days"
                      />
                    </label>
                    <label className="grid gap-1 text-xs">
                      Most pauses per task
                      <Input
                        type="number"
                        min={1}
                        max={10}
                        value={maxSplits}
                        onChange={(e) => setMaxSplits(e.target.value)}
                        className="h-8 w-24 rounded-md"
                        aria-label="Most pauses per task"
                      />
                    </label>
                  </div>
                ) : null}
              </fieldset>

              <ul className="text-muted-foreground grid gap-1 text-xs">
                <li>Tasks only ever move later, never earlier, and links and lags are kept.</li>
                <li>
                  Never moved: locked dates, &ldquo;must start/finish on&rdquo; dates, contract deadlines,
                  time-bar tasks, tasks at priority 1000 and tasks already under way
                  {split ? " (with splitting on, a task under way may still pause after today)" : ""}.
                </li>
                <li>Time the same person is booked on other projects counts as taken.</li>
              </ul>

              {overlayCount && canApply ? (
                <p className="border-amber-300 bg-amber-50 border p-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" role="note">
                  The Gantt has a what-if overlay on {plural(overlayCount, "task")}. The preview replaces it.
                </p>
              ) : null}
              {!canApply ? (
                <p className="bg-muted border p-2 text-xs" role="note">
                  You can see what levelling would do. Applying it needs permission to manage the schedule.
                </p>
              ) : null}
            </div>
          )}
          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </DialogBody>

        {/* DialogBody scrolls; a sticky footer would float 16px off the bottom here. */}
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
                data-testid={preview?.scenarioId ? "level-discard" : "level-back"}
                title={preview?.scenarioId ? "Remove the preview from the Gantt and go back to the options" : undefined}
              >
                {preview?.scenarioId ? "Discard" : "Change options"}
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
                    data-testid="level-show-gantt"
                  >
                    Look at the Gantt
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="rounded-md"
                    disabled={pending || !preview.canApply}
                    onClick={apply}
                    data-testid="level-apply"
                  >
                    {preview.kind === "clear" && !result.moves.length
                      ? "Clear the delays"
                      : `Apply ${plural(result.moves.length, "move")}`}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-md"
                  onClick={() => {
                    onPreviewChange(null);
                    onOpenChange(false);
                  }}
                >
                  Close
                </Button>
              )}
            </>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="rounded-md sm:mr-auto"
                disabled={pending}
                onClick={runClear}
                data-testid="level-clear"
                title="Put back what levelling did: clear levelling delays, return tasks levelling moved to their dates before, and take out the pauses it added. You see it first."
              >
                Clear levelling…
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="rounded-md"
                disabled={pending || work.length === 0}
                onClick={runPreview}
                data-testid="level-preview"
              >
                {pending ? "Working it out…" : "Preview"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A move's dates, with its times when levelling worked by the hour (1.42). */
function spanText(span: LevelSpan) {
  return span.label ?? formatDateRange(span.start, span.finish);
}

function PreviewBody({ preview }: { preview: Preview }) {
  const { result } = preview;
  const finish = result.finish;
  return (
    <div className="grid gap-4 text-sm" data-testid="level-result">
      <div className="grid gap-1">
        <p className="font-medium" data-testid="level-headline">
          {preview.kind === "clear"
            ? result.moves.length
              ? `${plural(result.moves.length, "task")} go back`
              : preview.cleared
                ? `${plural(preview.cleared, "levelling delay")} cleared; no dates change`
                : "Nothing to clear: levelling has not moved anything here"
            : `${
                result.moves.length
                  ? `${plural(result.moves.length, "task")} delayed`
                  : result.conflicts.length
                    ? "Nothing can move without breaking a rule"
                    : "Nothing needs to move: no one is over-booked"
              } · ${LEVEL_MODE_LABEL[result.mode].toLowerCase()}${
                result.basis === "hour" ? ", hour by hour" : ""
              }`}
        </p>
        <p
          data-testid="level-finish"
          className={cn(finish.days > 0 ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground")}
        >
          {finish.days === 0
            ? `${finishChangeLabel(0)} (${formatDayMonth(finish.before)})`
            : `${finishChangeLabel(finish.days)}: ${formatDayMonth(finish.before)} → ${formatDayMonth(finish.after)}`}
        </p>
        {result.resources.length ? (
          <ul className="flex flex-wrap gap-2 text-xs" aria-label="Over-booked days">
            {result.resources.map((r) => (
              <li key={r.resourceId} className="bg-muted px-2 py-0.5">
                {r.name}: over on {plural(r.before, "day")} → {r.after ? plural(r.after, "day") : "none"}
              </li>
            ))}
          </ul>
        ) : null}
        {preview.replaced ? (
          <p className="text-muted-foreground text-xs">
            Replaced the earlier what-if overlay ({plural(preview.replaced, "task")}).
          </p>
        ) : null}
      </div>

      {result.moves.length ? (
        <div className="overflow-x-auto border">
          <table className="w-full text-left text-xs" data-testid="level-moves">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="p-2 font-medium">Task</th>
                <th className="p-2 font-medium whitespace-nowrap">Now</th>
                <th className="p-2 font-medium whitespace-nowrap">
                  {preview.kind === "clear" ? "After clearing" : "Levelled"}
                </th>
                <th className="p-2 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {result.moves.map((m) => (
                <tr key={m.taskId} className="border-t align-top" data-level-move={m.taskId}>
                  <td className="p-2 font-medium">{m.title}</td>
                  <td className="text-muted-foreground p-2 whitespace-nowrap">{spanText(m.from)}</td>
                  <td className="p-2 whitespace-nowrap">{spanText(m.to)}</td>
                  <td className="p-2">
                    {m.pauses?.length ? (
                      <span className="grid gap-0.5" data-testid="level-move-pauses">
                        {m.days > 0 ? <span>Starts {plural(m.days, "working day")} later.</span> : null}
                        {m.pauses.map((p) => (
                          <span key={p}>{p}</span>
                        ))}
                        {m.finishDays ? (
                          <span className="text-muted-foreground">
                            Finishes {plural(m.finishDays, "working day")} later.
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      m.reason
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {result.conflicts.length ? (
        <section className="grid gap-2" data-testid="level-conflicts">
          <h4 className="font-medium">
            Could not fix ({result.conflicts.length})
          </h4>
          <ul className="grid gap-2">
            {result.conflicts.map((c) => (
              <li
                key={`${c.resourceId}:${c.taskId}:${c.first}`}
                className="border-l-2 border-amber-500 pl-2 text-xs"
              >
                <span className="font-medium">
                  {c.resourceName} · {formatDateRange(c.first, c.last)} ({plural(c.days, "day")})
                </span>
                <span className="text-muted-foreground block">{c.reason}</span>
              </li>
            ))}
          </ul>
          {result.mode === "within_float" ? (
            <p className="text-muted-foreground text-xs">
              To fix these too, preview again with &ldquo;{LEVEL_MODE_LABEL.allow_finish}&rdquo;.
            </p>
          ) : null}
        </section>
      ) : null}

      {result.protected.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer">
            {preview.kind === "clear"
              ? `Left as they are: ${plural(result.protected.length, "task")}`
              : `Not moved: ${plural(result.protected.length, "protected task")}`}
          </summary>
          <ul className="mt-1 grid gap-0.5">
            {result.protected.map((p) => (
              <li key={p.taskId}>
                {p.title} <span className="text-muted-foreground">· {p.why}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {!preview.canApply && result.moves.length ? (
        <p className="bg-muted border p-2 text-xs" role="note">
          Applying these moves needs permission to manage the schedule. Ask a project manager.
        </p>
      ) : null}
    </div>
  );
}

export type { Preview as LevelPreview };
