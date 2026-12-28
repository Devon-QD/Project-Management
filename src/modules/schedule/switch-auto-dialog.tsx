"use client";

import { useMemo, useState } from "react";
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
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatDateRange, formatDayMonth } from "@/lib/format";
import { SCHEDULE_MODE_HINT, SCHEDULE_MODE_LABEL } from "@/lib/schedule/auto-schedule";
import { finishChangeLabel } from "@/lib/schedule/leveling";
import { cn } from "@/lib/utils";
import {
  previewSwitchToAutomaticAction,
  setDefaultScheduleModeAction,
  type SwitchPreviewResponse,
} from "@/modules/schedule/auto-actions";
import { WHATIF_REFRESH_EVENT, showWhatIfOnGantt } from "@/modules/schedule/resource-events";
import {
  discardWhatIfAction,
  promoteWhatIfAction,
} from "@/modules/schedule/scenario-actions";
import type { Task } from "@/modules/tasks/store";

type Preview = Extract<SwitchPreviewResponse, { ok: true }>;

const APPLY_REASON = "Switched to automatic scheduling";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function tellGantt(projectId: string) {
  window.dispatchEvent(new CustomEvent(WHATIF_REFRESH_EVENT, { detail: { projectId } }));
}

/**
 * Switch to automatic (1.23): pick the whole project or some tasks, preview
 * every date that would move on the Gantt (what-if overlay, stored dates
 * unchanged), then Apply (each task switched and each move audited) or
 * Discard. Also holds the project's "new tasks are" setting.
 */
export function SwitchAutoDialog({
  open,
  onOpenChange,
  projectId,
  tasks,
  selectedTaskId,
  defaultScheduleMode,
  canManage,
  onDefaultModeChange,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  tasks: readonly Task[];
  selectedTaskId: string | null;
  defaultScheduleMode: "manual" | "auto";
  /** schedule.manage: may apply and change the project setting. */
  canManage: boolean;
  onDefaultModeChange: (mode: "manual" | "auto") => void;
  onApplied: () => void;
}) {
  const router = useRouter();
  const [pending, start] = usePendingAction();
  const [scope, setScope] = useState<"all" | "some">(selectedTaskId ? "some" : "all");
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(selectedTaskId ? [selectedTaskId] : [])
  );
  const [keepStarts, setKeepStarts] = useState(true);
  const [includeContract, setIncludeContract] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [lastSelected, setLastSelected] = useState(selectedTaskId);

  // Opening again with another task selected: start from that task.
  if (open && !preview && selectedTaskId !== lastSelected) {
    setLastSelected(selectedTaskId);
    if (selectedTaskId) {
      setScope("some");
      setPicked(new Set([selectedTaskId]));
    }
  }

  /** Tasks that can switch: manual leaves, and summaries someone made manual. */
  const candidates = useMemo(() => {
    const parents = new Set(tasks.filter((t) => t.parent_id).map((t) => t.parent_id!));
    return tasks.filter(
      (t) =>
        !t.deleted_at &&
        t.schedule_mode !== "auto" &&
        (!parents.has(t.id) || t.schedule_mode === "manual")
    );
  }, [tasks]);

  const runPreview = () => {
    setError(null);
    if (scope === "some" && picked.size === 0) {
      setError("Pick at least one task, or switch the whole project.");
      return;
    }
    start(async () => {
      const res = await previewSwitchToAutomaticAction({
        projectId,
        taskIds: scope === "some" ? [...picked] : null,
        includeContract,
        keepStarts,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPreview(res);
      if (res.scenarioId) tellGantt(projectId);
    });
  };

  const apply = () => {
    if (!preview?.scenarioId) return;
    start(async () => {
      const res = await promoteWhatIfAction({ scenarioId: preview.scenarioId!, reason: APPLY_REASON });
      if (!res.ok) {
        if (res.error === "not_found") {
          toast.error("This preview was discarded elsewhere. Preview again.");
          setPreview(null);
          tellGantt(projectId);
        } else {
          toast.error(String(res.error));
        }
        return;
      }
      const moved = "moved" in res && typeof res.moved === "number" ? res.moved : 0;
      const words = `${plural(res.promoted, "task")} now automatic${
        moved ? `, ${plural(moved, "task")} moved` : ""
      }. Each change is in the task's history and the audit log.`;
      if (res.errors.length) toast.warning(`${words} ${res.errors[0]}`);
      else toast.success(words);
      setPreview(null);
      tellGantt(projectId);
      onApplied();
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

  const changeDefault = (mode: "manual" | "auto") => {
    start(async () => {
      const res = await setDefaultScheduleModeAction({ projectId, mode });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onDefaultModeChange(res.mode);
      toast.success(`New tasks in this project are ${SCHEDULE_MODE_LABEL[res.mode].toLowerCase()}.`);
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        scrollable
        className="w-[min(52rem,100%)] max-w-none rounded-md sm:max-w-none"
        data-testid="switch-auto-dialog"
      >
        <DialogHeader>
          <DialogTitle>{preview ? "Switch to automatic: preview" : "Switch to automatic"}</DialogTitle>
          <DialogDescription>
            {preview
              ? preview.scenarioId
                ? "Shown on the Gantt as a what-if overlay. Nothing is saved until you apply."
                : "Nothing has been saved."
              : "Automatic tasks follow their links, durations and calendar: when a task before them moves, they move too. You see every move, and why, before anything is saved."}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {preview ? (
            <PreviewBody preview={preview} />
          ) : (
            <div className="grid gap-4 text-sm">
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">Which tasks?</legend>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="switch-scope"
                      checked={scope === "all"}
                      onChange={() => setScope("all")}
                      data-testid="switch-auto-scope-all"
                    />
                    The whole project
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="switch-scope"
                      checked={scope === "some"}
                      onChange={() => setScope("some")}
                      data-testid="switch-auto-scope-some"
                    />
                    Only the ones I pick
                  </label>
                </div>
                {scope === "some" ? (
                  candidates.length ? (
                    <ul className="grid max-h-56 gap-1 overflow-y-auto border p-2" aria-label="Tasks to switch">
                      {candidates.map((t) => (
                        <li key={t.id}>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={picked.has(t.id)}
                              data-testid={`switch-auto-pick-${t.id}`}
                              onChange={(e) =>
                                setPicked((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(t.id);
                                  else next.delete(t.id);
                                  return next;
                                })
                              }
                            />
                            <span className="truncate">{t.title}</span>
                            <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
                              {t.start_date ? formatDateRange(t.start_date, t.end_date) : "No dates"}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-xs">Every task is already automatic.</p>
                  )
                ) : null}
              </fieldset>

              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">How</legend>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={keepStarts}
                    onChange={(e) => setKeepStarts(e.target.checked)}
                    data-testid="switch-auto-keep-starts"
                  />
                  <span>
                    Keep the start of tasks with nothing before them
                    <span className="text-muted-foreground block text-xs">
                      They get &ldquo;Start no earlier than&rdquo; their start, so they stay put. Without it they move to
                      the project start.
                    </span>
                  </span>
                </label>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={includeContract}
                    onChange={(e) => setIncludeContract(e.target.checked)}
                    data-testid="switch-auto-include-contract"
                  />
                  <span>
                    Include tasks tied to a contract date
                    <span className="text-muted-foreground block text-xs">
                      Contract deadlines and time bars are left manual unless you tick this: an automatic task can move
                      past its contract date.
                    </span>
                  </span>
                </label>
              </fieldset>

              <fieldset className="grid gap-2" data-testid="switch-auto-default">
                <legend className="mb-1 font-medium">New tasks in this project are</legend>
                <div className="flex flex-wrap gap-2">
                  {(["manual", "auto"] as const).map((m) => (
                    <label
                      key={m}
                      className={cn(
                        "flex cursor-pointer gap-2 rounded-md border p-2",
                        defaultScheduleMode === m ? "border-primary bg-primary/10" : "hover:bg-muted",
                        (!canManage || pending) && "cursor-not-allowed opacity-60"
                      )}
                    >
                      <input
                        type="radio"
                        name="switch-default"
                        className="mt-0.5"
                        checked={defaultScheduleMode === m}
                        disabled={!canManage || pending}
                        onChange={() => changeDefault(m)}
                        data-testid={`switch-auto-default-${m}`}
                      />
                      <span>
                        <span className="font-medium">{SCHEDULE_MODE_LABEL[m]}</span>
                        <span className="text-muted-foreground block text-xs">{SCHEDULE_MODE_HINT[m]}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">Saved at once. Tasks already there keep their mode.</p>
              </fieldset>
            </div>
          )}
          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </DialogBody>

        <DialogFooter className="static rounded-b-md">
          {preview ? (
            <>
              <Button
                type="button"
                size="sm"
                variant={preview.scenarioId ? "outline" : "ghost"}
                className="rounded-md sm:mr-auto"
                disabled={pending}
                onClick={discard}
                data-testid={preview.scenarioId ? "switch-auto-discard" : "switch-auto-back"}
                title={preview.scenarioId ? "Remove the preview from the Gantt and go back to the options" : undefined}
              >
                {preview.scenarioId ? "Discard" : "Change options"}
              </Button>
              {preview.scenarioId ? (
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
                    data-testid="switch-auto-show-gantt"
                  >
                    Look at the Gantt
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="rounded-md"
                    disabled={pending || !preview.canApply || !preview.switching.length}
                    onClick={apply}
                    data-testid="switch-auto-apply"
                  >
                    Switch {plural(preview.switching.length, "task")}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-md"
                  onClick={() => {
                    setPreview(null);
                    onOpenChange(false);
                  }}
                >
                  Close
                </Button>
              )}
            </>
          ) : (
            <>
              <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="rounded-md"
                disabled={pending}
                onClick={runPreview}
                data-testid="switch-auto-preview"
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

function PreviewBody({ preview }: { preview: Preview }) {
  const { finish } = preview;
  const listOf = (items: { title: string }[]) => items.map((t) => `“${t.title}”`).join(", ");
  return (
    <div className="grid gap-4 text-sm" data-testid="switch-auto-result">
      <div className="grid gap-1">
        <p className="font-medium" data-testid="switch-auto-headline">
          {preview.switching.length
            ? `${plural(preview.switching.length, "task")} become automatic · ${
                preview.moves.length
                  ? `${plural(preview.moves.length, "task")} ${preview.moves.length === 1 ? "moves" : "move"}`
                  : "no dates move"
              }`
            : "No task to switch"}
        </p>
        <p
          data-testid="switch-auto-finish"
          className={cn(finish.days > 0 ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground")}
        >
          {finish.days === 0
            ? `${finishChangeLabel(0)}${finish.before ? ` (${formatDayMonth(finish.before)})` : ""}`
            : `${finishChangeLabel(finish.days)}: ${formatDayMonth(finish.before)} → ${formatDayMonth(finish.after)}`}
        </p>
        {preview.replaced ? (
          <p className="text-muted-foreground text-xs">
            Replaced the earlier what-if overlay ({plural(preview.replaced, "task")}).
          </p>
        ) : null}
        {!preview.canApply ? (
          <p className="text-muted-foreground text-xs">
            Only people who manage the schedule can apply this. Nothing has been saved.
          </p>
        ) : null}
      </div>

      {preview.moves.length ? (
        <div className="overflow-x-auto border">
          <table className="w-full text-left text-xs" data-testid="switch-auto-moves">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="p-2 font-medium">Task</th>
                <th className="p-2 font-medium whitespace-nowrap">Now</th>
                <th className="p-2 font-medium whitespace-nowrap">Automatic</th>
                <th className="p-2 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {preview.moves.map((m) => (
                <tr key={m.taskId} className="border-t align-top" data-switch-move={m.taskId}>
                  <td className="p-2 font-medium">{m.title}</td>
                  <td className="text-muted-foreground p-2 whitespace-nowrap">
                    {formatDateRange(m.from.start, m.from.finish)}
                  </td>
                  <td className="p-2 whitespace-nowrap">{formatDateRange(m.to.start, m.to.finish)}</td>
                  <td className="p-2">{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {preview.anchored.length ? (
        <p className="text-muted-foreground text-xs" data-testid="switch-auto-anchored">
          Nothing comes before {listOf(preview.anchored)}: {preview.anchored.length === 1 ? "it keeps its" : "they keep their"}{" "}
          start as &ldquo;Start no earlier than&rdquo;.
        </p>
      ) : null}
      {preview.loops.length ? (
        <section className="grid gap-1" data-testid="switch-auto-loops">
          <h4 className="font-medium">Links in a loop</h4>
          {preview.loops.map((l) => (
            <p key={l.ids.join(">")} className="text-xs">
              {l.titles.join(" → ")} → {l.titles[0]}: these keep their dates until a link is removed.
            </p>
          ))}
        </section>
      ) : null}
      {preview.contract.length ? (
        <p className="text-xs" data-testid="switch-auto-contract">
          Left manual, tied to a contract date: {listOf(preview.contract)}.
        </p>
      ) : null}
      {preview.recurring.length ? (
        <p className="text-muted-foreground text-xs">
          Recurring occurrences stay manual (their dates follow the series): {listOf(preview.recurring)}.
        </p>
      ) : null}
      {preview.skipped.length ? (
        <p className="text-muted-foreground text-xs">
          Left where they are: {preview.skipped.map((s) => `“${s.title}” (${s.why})`).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}
