"use client";

import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cn } from "@/lib/utils";
import {
  setTaskDependenciesAction,
  type SuccessorShiftPreview,
} from "@/modules/tasks/actions";
import { DEPENDENCY_LABEL, DEPENDENCY_TYPES } from "@/modules/tasks/dependencies";
import { LagInput, SuccessorShiftPrompt, type LagValue } from "@/modules/tasks/dependency-ui";
import type { DependencyType, Task } from "@/modules/tasks/store";
import {
  lagWords,
  successorLinks,
  successorOptions,
  withSuccessorLink,
  type SuccessorLink,
} from "@/modules/tasks/successors";
import { formatLag } from "@/lib/schedule/part-day";
import { linkLabel } from "@/modules/tasks/activity";

const fieldClass = "border-input bg-background h-7 rounded-md border px-2 text-xs";

type Draft = { type: DependencyType } & LagValue;

const sameLag = (a: LagValue, b: LagValue) =>
  a.lag_days === b.lag_days && (a.lag_unit ?? null) === (b.lag_unit ?? null) && (a.lag_hours ?? null) === (b.lag_hours ?? null);

/**
 * Tasks that follow this one. Each change saves the successor's own link
 * list through the dependency action (its version check and audit), then
 * offers to shift successors that now start too early.
 */
export function SuccessorsEditor({
  task,
  tasks,
  canEditTask,
  onSaved,
  partDay,
  hoursPerDay,
}: {
  task: Task;
  tasks: Task[];
  /** Whether this person may change that task (a successor's links live on it). */
  canEditTask: (t: Task) => boolean;
  onSaved: (t: Task) => void;
  /** Part-day scheduling (1.25): lags may be in hours. */
  partDay?: boolean;
  hoursPerDay?: number;
}) {
  const links = useMemo(() => successorLinks(tasks, task.id), [tasks, task.id]);
  const options = useMemo(() => successorOptions(tasks, task.id), [tasks, task.id]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [adding, setAdding] = useState("");
  const [addType, setAddType] = useState<DependencyType>("FS");
  const [addLag, setAddLag] = useState<LagValue>({ lag_days: 0 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [shifts, setShifts] = useState<SuccessorShiftPreview[] | null>(null);
  const [pending, run] = usePendingAction();
  const anyEditable = options.some((o) => canEditTask(o.task)) || links.some((l) => canEditTask(l.task));

  function save(succ: Task, link: Draft | null, done: string) {
    run(async () => {
      const res = await setTaskDependenciesAction({
        taskId: succ.id,
        version: succ.version,
        dependencies: withSuccessorLink(succ, task.id, link),
        shiftsFrom: task.id,
      });
      if (!res.ok) {
        setNotice(null);
        setError(res.message ?? "Could not save the link.");
        if (res.task) onSaved(res.task);
        return;
      }
      setError(null);
      setNotice(done);
      setDrafts((d) => {
        const next = { ...d };
        delete next[succ.id];
        return next;
      });
      onSaved(res.task);
      const preview = res.shiftsFrom?.shifts ?? [];
      setShifts(preview.length ? preview : null);
    });
  }

  function row(l: SuccessorLink) {
    const editable = canEditTask(l.task);
    const draft = drafts[l.task.id];
    const saved: Draft = {
      type: l.type,
      lag_days: l.lag_days,
      ...(l.lag_unit ? { lag_unit: l.lag_unit, lag_hours: l.lag_hours ?? 0 } : {}),
    };
    const cur: Draft = draft ?? saved;
    const dirty = Boolean(draft) && (draft!.type !== l.type || !sameLag(draft!, saved));
    if (!editable) {
      return (
        <li key={l.task.id} data-successor-row className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="min-w-0 flex-1 truncate font-medium">{l.task.title}</span>
          <span className="text-muted-foreground tabular-nums" title={DEPENDENCY_LABEL[l.type]}>
            {l.lag_unit === "ed" || l.lag_unit === "eh"
              ? `${l.type}${formatLag(l)} · elapsed`
              : linkLabel(l.type, l.lag_days, l.lag_unit === "h" ? l.lag_hours : null)}
            {l.lag_unit !== "ed" && l.lag_unit !== "eh" && lagWords(l.lag_days, l.lag_unit === "h" ? l.lag_hours : null)
              ? ` · ${lagWords(l.lag_days, l.lag_unit === "h" ? l.lag_hours : null)}`
              : ""}
          </span>
        </li>
      );
    }
    return (
      <li key={l.task.id} data-successor-row className="pm-activity-enter flex flex-wrap items-center gap-1.5 text-xs">
        {/* Phones: the title gets its own line instead of shrinking to "Inst…". */}
        <span className="min-w-0 flex-1 basis-full truncate font-medium sm:basis-0" title={l.task.title}>
          {l.task.title}
        </span>
        <select
          aria-label={`Successor link type for ${l.task.title}`}
          value={cur.type}
          title={DEPENDENCY_LABEL[cur.type]}
          disabled={pending}
          onChange={(e) =>
            setDrafts((d) => ({ ...d, [l.task.id]: { ...cur, type: e.target.value as DependencyType } }))
          }
          className={fieldClass}
        >
          {DEPENDENCY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t} · {DEPENDENCY_LABEL[t]}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1" title="Positive = lag (wait), negative = lead (overlap)">
          <span className="text-muted-foreground">Lag</span>
          <LagInput
            value={cur}
            label={(unit) => `Successor lag ${unit} for ${l.task.title}`}
            partDay={partDay}
            hoursPerDay={hoursPerDay}
            disabled={pending}
            onChange={(v) => setDrafts((d) => ({ ...d, [l.task.id]: { type: cur.type, ...v } }))}
            className={cn(fieldClass, "w-16")}
          />
        </label>
        {dirty ? (
          <Button
            type="button"
            size="sm"
            className="h-7 rounded-md text-xs"
            disabled={pending}
            onClick={() => save(l.task, cur, `Link to “${l.task.title}” saved.`)}
          >
            Save
          </Button>
        ) : null}
        <button
          type="button"
          className="text-destructive underline disabled:opacity-50"
          aria-label={`Remove successor ${l.task.title}`}
          disabled={pending}
          onClick={() => save(l.task, null, `“${l.task.title}” no longer follows this task.`)}
        >
          Remove
        </button>
      </li>
    );
  }

  const picked = options.find((o) => o.task.id === adding)?.task ?? null;

  return (
    // minmax(0,1fr): long titles and the shift table must not widen the drawer.
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2"
      data-testid="task-successors"
      onClick={(e) => e.stopPropagation()}
    >
      {links.length ? (
        <ul className="grid gap-1.5">{links.map(row)}</ul>
      ) : (
        <p className="text-muted-foreground text-xs">No successors.</p>
      )}
      {anyEditable ? (
        <div className="flex flex-wrap gap-1.5">
          <select
            aria-label="Add successor"
            value={adding}
            disabled={pending}
            onChange={(e) => setAdding(e.target.value)}
            className={cn(fieldClass, "h-8 min-w-0 flex-1 basis-40 text-xs")}
          >
            <option value="">Add successor…</option>
            {options.map(({ task: t, loops }) => {
              const blocked = loops || !canEditTask(t);
              return (
                <option key={t.id} value={t.id} disabled={blocked}>
                  {t.wbs_code ? `${t.wbs_code} · ` : ""}
                  {t.title}
                  {loops ? " (would create a loop)" : !canEditTask(t) ? " (you can't edit it)" : ""}
                </option>
              );
            })}
          </select>
          <select
            aria-label="New successor link type"
            value={addType}
            disabled={pending}
            onChange={(e) => setAddType(e.target.value as DependencyType)}
            className={cn(fieldClass, "h-8")}
          >
            {DEPENDENCY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <LagInput
            value={addLag}
            label={(unit) => `New successor lag ${unit}`}
            partDay={partDay}
            hoursPerDay={hoursPerDay}
            disabled={pending}
            onChange={setAddLag}
            className={cn(fieldClass, "h-8 w-16")}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            disabled={!picked || pending}
            onClick={() => {
              if (!picked) return;
              save(picked, { type: addType, ...addLag }, `“${picked.title}” now follows this task.`);
              setAdding("");
              setAddLag({ lag_days: 0 });
              setAddType("FS");
            }}
          >
            {pending ? "Saving…" : "Add"}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      {notice && !error ? <p className="text-xs">{notice}</p> : null}
      {shifts ? (
        // The prompt's date columns don't wrap: scroll them inside, not the drawer.
        <div className="min-w-0 overflow-x-auto">
          <SuccessorShiftPrompt
            taskId={task.id}
            shifts={shifts}
            defaultReason={`Linked after “${task.title}”`}
            onDone={(moved) => {
              moved.forEach(onSaved);
              setShifts(null);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
