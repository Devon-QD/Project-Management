"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatIsoDate } from "@/lib/format";
import { materialQuantity } from "@/lib/schedule/cost-loading";
import {
  EFFORT_KEEP_HINT,
  EFFORT_KEEP_LABEL,
  EFFORT_TYPES,
  applyEffortEdit,
  effortChangeReason,
  effortChanged,
  effortClock,
  finishFromDuration,
  isEffortDriven,
  pickTaskCalendar,
  quantityDurationDays,
  seedEffortState,
  totalOvertime,
  totalUnits,
  workingDurationDays,
  type EffortEdit,
  type EffortState,
} from "@/lib/schedule/effort";
import { cn } from "@/lib/utils";
import { toTimedWorkCalendar } from "@/lib/schedule/working-time";
import { RATE_TABLES, rateTableOf, type RateTable } from "@/lib/schedule/availability";
import { setTaskAssignmentsAction } from "@/modules/schedule/import/actions";
import type {
  ScheduleAssignment,
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";
import { RESOURCES_CHANGED_EVENT } from "@/modules/schedule/resource-events";
import { changeTaskDatesAction, type SuccessorShiftPreview } from "@/modules/tasks/actions";
import { SuccessorShiftPrompt } from "@/modules/tasks/dependency-ui";
import type { TaskSegment } from "@/lib/schedule/segments";
import type { Task } from "@/modules/tasks/store";
import { useRecordTaskUndo } from "@/modules/tasks/task-undo";

const cellInput =
  "border-input bg-background h-7 w-20 rounded-md border px-1.5 text-right text-xs tabular-nums";

const fmtHours = (n: number) => `${Math.round(n * 10) / 10}`;
const fmtPct = (units: number) => `${Math.round(units * 1000) / 10}`;
const days = (n: number) => `${n} working day${n === 1 ? "" : "s"}`;

/**
 * Number box that only commits on blur or Enter, so typing "150" is not
 * applied as 1, 15, 150 (each step would recompute the others).
 */
function NumberCell({
  value,
  label,
  disabled,
  onCommit,
  testId,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  onCommit: (n: number) => void;
  testId?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const n = Number(text.trim());
    if (text.trim() === "" || !Number.isFinite(n) || n < 0) {
      setText(value);
      return;
    }
    if (text !== value) onCommit(n);
  };
  return (
    <input
      type="number"
      min={0}
      step="any"
      inputMode="decimal"
      aria-label={label}
      data-testid={testId}
      className={cellInput}
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

type Props = {
  task: Task;
  resources: ScheduleResource[];
  assignments: ScheduleAssignment[];
  calendars: ScheduleCalendar[];
  canEdit: boolean;
  /** Task and its assignments after a save (dates may have moved too). */
  onSaved: (task: Task, assignments: ScheduleAssignment[]) => void;
  /** The server sent back a newer task (conflict, failed date change). */
  onTask: (task: Task) => void;
  onSuccessorsMoved: (tasks: Task[]) => void;
  /** A split task's pieces: its duration counts only their working days. */
  segments?: readonly TaskSegment[] | null;
  /** The project has a baseline, so moving the finish needs a reason (1.33). */
  reasonRequired?: boolean;
};

/**
 * The drawer's Resources section: who works on the task, at what %, for how
 * many hours, and what stays put when one of those changes. Work resources
 * drive the maths (lib/schedule/effort.ts); materials and costs are listed
 * with a quantity only. Nothing is saved until "Save resources"; a duration
 * change moves the finish through the audited date change, which then offers
 * to shift successors.
 */
/**
 * Which of the resource's cost rate tables (A–E, 1.40) the assignment costs
 * at, as Project's Cost Rate Table: day and night rates, or hire rates.
 */
function RateTablePick({
  resourceId,
  name,
  value,
  disabled,
  onChange,
}: {
  resourceId: string;
  name: string;
  value: RateTable;
  disabled: boolean;
  onChange: (t: RateTable) => void;
}) {
  return (
    <label className="text-muted-foreground mt-0.5 flex items-center gap-1 text-[11px]">
      Rates
      <select
        aria-label={`Rate table for ${name}`}
        data-testid={`assignment-rate-table-${resourceId}`}
        className="border-input bg-background h-6 rounded-md border px-1 text-[11px]"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(rateTableOf(e.target.value))}
        title="The resource's cost rate table this assignment is costed at. A table with no rates costs table A."
      >
        {RATE_TABLES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TaskResourcesEditor({
  task,
  resources,
  assignments,
  calendars,
  canEdit,
  onSaved,
  onTask,
  onSuccessorsMoved,
  segments = null,
  reasonRequired = true,
}: Props) {
  const recordUndo = useRecordTaskUndo();
  const [pending, run] = usePendingAction();
  const [error, setError] = useState<string | null>(null);
  const [offer, setOffer] = useState<{ shifts: SuccessorShiftPreview[]; reason: string } | null>(null);
  /** Null = nothing edited (show what is saved). */
  const [draft, setDraft] = useState<EffortState | null>(null);
  /** Material / cost rows: resource id → quantity. Null = unchanged. */
  const [otherDraft, setOtherDraft] = useState<{ resource_id: string; units: number }[] | null>(null);
  const [rate, setRate] = useState<number | null | undefined>(undefined);
  /** Rate table A–E by resource (1.40). Null = unchanged. */
  const [tableDraft, setTableDraft] = useState<Record<string, RateTable> | null>(null);
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState("");

  const resById = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);
  const calRow = pickTaskCalendar(calendars, task.calendar_id);
  // Carries the calendar's working times, if any: each day then counts its own hours.
  const workCal = useMemo(() => (calRow ? toTimedWorkCalendar(calRow) : null), [calRow]);
  const savedRate = task.production_rate ?? null;
  const currentRate = rate === undefined ? savedRate : rate;

  const seed = useMemo(
    () =>
      seedEffortState({
        type: task.effort_type,
        effortDriven: task.effort_driven,
        durationDays: workingDurationDays(task.start_date, task.end_date, workCal, segments),
        hoursPerDay: calRow?.hours_per_day,
        workHours: task.work_hours,
        assignments: assignments.filter((a) => resById.get(a.resource_id)?.type === "work"),
        qtyPlanned: task.qty_planned,
        productionRate: task.production_rate,
        clock: effortClock(task.start_date, workCal, segments),
      }),
    [task, assignments, resById, workCal, calRow?.hours_per_day, segments]
  );
  const savedOthers = useMemo(
    () =>
      assignments
        .filter((a) => {
          const t = resById.get(a.resource_id)?.type;
          return t === "material" || t === "cost";
        })
        // A material's quantity: its work when the file gave one (0.25 an hour
        // over 24 hours is 6), else its units. Saving writes it as units.
        .map((a) => ({
          resource_id: a.resource_id,
          units: resById.get(a.resource_id)?.type === "material" ? materialQuantity(a) : a.units,
        })),
    [assignments, resById]
  );
  const savedTables = useMemo(
    () => Object.fromEntries(assignments.map((a) => [a.resource_id, rateTableOf(a.rate_table)])) as Record<string, RateTable>,
    [assignments]
  );
  const tables = tableDraft ?? savedTables;
  const tableOf = (resourceId: string): RateTable => tables[resourceId] ?? "A";
  const tablesChanged = Object.keys({ ...tables, ...savedTables }).some(
    (id) => (tables[id] ?? "A") !== (savedTables[id] ?? "A")
  );
  const state = draft ?? seed;
  const others = otherDraft ?? savedOthers;
  const rateChanged = (currentRate ?? null) !== savedRate;
  const othersChanged = JSON.stringify(others) !== JSON.stringify(savedOthers);
  const dirty = effortChanged(seed, state) || rateChanged || othersChanged || tablesChanged;

  const durationMoved = state.durationDays !== seed.durationDays;
  const newFinish =
    task.start_date && durationMoved
      ? finishFromDuration(task.start_date, state.durationDays, workCal, segments)
      : null;
  const finishMoves = Boolean(newFinish && newFinish !== task.end_date);
  const blockedByLock = finishMoves && Boolean(task.date_locked);
  const askReason = finishMoves && Boolean(task.start_date || task.end_date);
  // Required once the project has a baseline (1.33); optional before.
  const needsReason = askReason && reasonRequired;
  const qty = task.qty_planned && task.qty_planned > 0 ? task.qty_planned : null;
  const qtyDays = quantityDurationDays(qty, currentRate, totalUnits(state.assignments) || 1);
  const shared = isEffortDriven(state);
  const unassigned = resources.filter(
    (r) =>
      !state.assignments.some((a) => a.resource_id === r.id) &&
      !others.some((o) => o.resource_id === r.id)
  );

  function edit(e: EffortEdit) {
    const next = applyEffortEdit(state, e);
    setDraft(next);
    if (!reason || reason === effortChangeReason(seed, state)) {
      setReason(next.durationDays !== seed.durationDays ? effortChangeReason(seed, next) : "");
    }
  }

  function addResource(id: string) {
    const r = resById.get(id);
    if (!r) return;
    if (r.type === "work") edit({ kind: "add", resourceId: id, units: 1 });
    else setOtherDraft([...others, { resource_id: id, units: 1 }]);
  }

  function reset() {
    setDraft(null);
    setOtherDraft(null);
    setTableDraft(null);
    setRate(undefined);
    setReason("");
    setError(null);
  }

  function save() {
    if (needsReason && !reason.trim()) {
      setError("Give a short reason for moving the finish date.");
      return;
    }
    const finish = finishMoves ? newFinish : null;
    run(async () => {
      let version = task.version;
      let shifts: SuccessorShiftPreview[] = [];
      if (finish) {
        const moved = await changeTaskDatesAction({
          taskId: task.id,
          version: task.version,
          start_date: task.start_date,
          end_date: finish,
          reason: reason.trim(),
          source: "drawer",
        });
        if (!moved.ok) {
          setError(moved.message ?? "Could not move the finish date.");
          if (moved.task) onTask(moved.task);
          return;
        }
        recordUndo({
          kind: "dates",
          label: `Dates · ${task.title}`,
          source: "drawer",
          items: [{ taskId: task.id, start_date: task.start_date, end_date: task.end_date }],
        });
        version = moved.task.version;
        shifts = moved.successorShifts;
      }
      const res = await setTaskAssignmentsAction({
        taskId: task.id,
        version,
        rows: [
          ...state.assignments.map((a) => ({
            resource_id: a.resource_id,
            units: a.units,
            work_hours: a.work_hours,
            overtime_hours: a.overtime_hours && a.overtime_hours > 0 ? a.overtime_hours : null,
            rate_table: tableOf(a.resource_id),
          })),
          ...others.map((o) => ({
            resource_id: o.resource_id,
            units: o.units,
            work_hours: null,
            rate_table: tableOf(o.resource_id),
          })),
        ],
        effort: {
          effort_type: state.type,
          effort_driven: state.effortDriven,
          work_hours: state.workHours > 0 ? state.workHours : null,
          production_rate: currentRate && currentRate > 0 ? currentRate : null,
        },
      });
      if (!res.ok) {
        setError(res.error);
        if (res.task) onTask(res.task);
        return;
      }
      reset();
      onSaved(res.task, res.assignments);
      window.dispatchEvent(
        new CustomEvent(RESOURCES_CHANGED_EVENT, { detail: { projectId: task.project_id } })
      );
      if (shifts.length) setOffer({ shifts, reason: reason.trim() });
    });
  }

  if (offer) {
    return (
      <SuccessorShiftPrompt
        taskId={task.id}
        shifts={offer.shifts}
        defaultReason={offer.reason}
        reasonRequired={reasonRequired}
        onDone={(moved) => {
          if (moved.length) {
            const movedIds = new Set(moved.map((m) => m.id));
            recordUndo({
              kind: "dates",
              label: `Dates · ${moved.length} successor(s)`,
              source: "dependency",
              items: offer.shifts
                .filter((s) => movedIds.has(s.id))
                .map((s) => ({ taskId: s.id, start_date: s.from.start, end_date: s.from.end })),
            });
            onSuccessorsMoved(moved);
          }
          setOffer(null);
        }}
      />
    );
  }

  if (!resources.length) {
    return canEdit ? (
      <p className="text-muted-foreground text-xs">
        No resources on this project yet. Add people, crews or plant from Schedule → Resources.
      </p>
    ) : null;
  }

  const disabled = !canEdit || pending;

  return (
    <div className="space-y-3 text-xs" data-testid="task-resources-editor">
      <table className="w-full text-left">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">Resource</th>
            <th className="py-1 pr-2 text-right font-medium">Units %</th>
            <th className="py-1 pr-2 text-right font-medium">Hours</th>
            <th
              className="py-1 pr-2 text-right font-medium"
              title="Overtime hours within the hours. Only regular hours need days, so overtime shortens the task."
            >
              Overtime
            </th>
            <th className="w-6" />
          </tr>
        </thead>
        <tbody>
          {state.assignments.map((a) => {
            const r = resById.get(a.resource_id);
            const over = r?.max_units != null && a.units > r.max_units + 1e-9;
            return (
              <tr key={a.resource_id} className="border-t" data-assignment-row={a.resource_id}>
                <td className="py-1 pr-2">
                  <span className="font-medium">{r?.name ?? "Unknown resource"}</span>
                  {over ? (
                    <span className="text-health-at-risk block">
                      Above {fmtPct(r!.max_units!)}% available
                    </span>
                  ) : null}
                  <RateTablePick
                    resourceId={a.resource_id}
                    name={r?.name ?? "resource"}
                    value={tableOf(a.resource_id)}
                    disabled={disabled}
                    onChange={(t) => setTableDraft({ ...tables, [a.resource_id]: t })}
                  />
                </td>
                <td className="py-1 pr-2 text-right">
                  <NumberCell
                    value={fmtPct(a.units)}
                    label={`Units % for ${r?.name ?? "resource"}`}
                    testId={`assignment-units-${a.resource_id}`}
                    disabled={disabled}
                    onCommit={(pct) => edit({ kind: "units", resourceId: a.resource_id, units: pct / 100 })}
                  />
                </td>
                <td className="py-1 pr-2 text-right">
                  <NumberCell
                    value={fmtHours(a.work_hours)}
                    label={`Hours for ${r?.name ?? "resource"}`}
                    testId={`assignment-hours-${a.resource_id}`}
                    disabled={disabled}
                    onCommit={(h) => edit({ kind: "work", resourceId: a.resource_id, workHours: h })}
                  />
                </td>
                <td className="py-1 pr-2 text-right">
                  <NumberCell
                    value={fmtHours(a.overtime_hours ?? 0)}
                    label={`Overtime hours for ${r?.name ?? "resource"}`}
                    testId={`assignment-overtime-${a.resource_id}`}
                    disabled={disabled || r?.type !== "work"}
                    onCommit={(h) => edit({ kind: "overtime", resourceId: a.resource_id, overtimeHours: h })}
                  />
                </td>
                <td className="py-1 text-right">
                  {canEdit ? (
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground p-0.5"
                      aria-label={`Remove ${r?.name ?? "resource"}`}
                      disabled={pending}
                      onClick={() => edit({ kind: "remove", resourceId: a.resource_id })}
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {others.map((o) => {
            const r = resById.get(o.resource_id);
            return (
              <tr key={o.resource_id} className="border-t" data-assignment-row={o.resource_id}>
                <td className="py-1 pr-2">
                  <span className="font-medium">{r?.name ?? "Unknown resource"}</span>
                  <span className="text-muted-foreground block">
                    {r?.type === "material" ? "Material" : "Cost"}
                  </span>
                  {r?.type === "material" ? (
                    <RateTablePick
                      resourceId={o.resource_id}
                      name={r.name}
                      value={tableOf(o.resource_id)}
                      disabled={disabled}
                      onChange={(t) => setTableDraft({ ...tables, [o.resource_id]: t })}
                    />
                  ) : null}
                </td>
                <td className="py-1 pr-2 text-right" colSpan={3}>
                  {r?.type === "material" ? (
                    <span className="inline-flex items-center gap-1">
                      <NumberCell
                        value={String(o.units)}
                        label={`Quantity of ${r.name}`}
                        disabled={disabled}
                        onCommit={(n) =>
                          setOtherDraft(others.map((x) => (x.resource_id === o.resource_id ? { ...x, units: n } : x)))
                        }
                      />
                      <span className="text-muted-foreground">{r.unit_label || "units"}</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="py-1 text-right">
                  {canEdit ? (
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground p-0.5"
                      aria-label={`Remove ${r?.name ?? "resource"}`}
                      disabled={pending}
                      onClick={() => setOtherDraft(others.filter((x) => x.resource_id !== o.resource_id))}
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {!state.assignments.length && !others.length ? (
            <tr className="border-t">
              <td colSpan={5} className="text-muted-foreground py-2">
                Nobody assigned yet.
              </td>
            </tr>
          ) : null}
        </tbody>
        <tfoot>
          <tr className="border-t font-medium">
            <td className="py-1 pr-2">Total</td>
            <td className="py-1 pr-2 text-right tabular-nums" data-testid="assignment-total-units">
              {fmtPct(totalUnits(state.assignments))}%
            </td>
            <td className="py-1 pr-2 text-right">
              <NumberCell
                value={fmtHours(state.workHours)}
                label="Total hours"
                testId="assignment-total-hours"
                disabled={disabled || Boolean(state.quantity)}
                onCommit={(h) => edit({ kind: "totalWork", workHours: h })}
              />
            </td>
            <td className="py-1 pr-2 text-right tabular-nums" data-testid="assignment-total-overtime">
              {fmtHours(totalOvertime(state.assignments))}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>

      {canEdit && unassigned.length ? (
        <select
          aria-label="Add a resource"
          className="border-input bg-background h-8 w-full rounded-md border px-2"
          value={adding}
          disabled={pending}
          onChange={(e) => {
            setAdding("");
            if (e.target.value) addResource(e.target.value);
          }}
        >
          <option value="">+ Add a resource…</option>
          {unassigned.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
              {r.type !== "work" ? ` (${r.type})` : ""}
            </option>
          ))}
        </select>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1">
          <span className="text-muted-foreground font-medium">Duration (working days)</span>
          <NumberCell
            value={String(state.durationDays)}
            label="Duration in working days"
            testId="effort-duration"
            disabled={disabled || Boolean(state.quantity)}
            onCommit={(n) => edit({ kind: "duration", durationDays: n })}
          />
        </label>
        <label className="grid gap-1">
          <span className="text-muted-foreground font-medium">
            Production rate ({task.qty_unit || "qty"}/day at 100%)
          </span>
          <NumberCell
            value={currentRate != null ? String(currentRate) : ""}
            label="Production rate"
            testId="effort-production-rate"
            disabled={disabled}
            onCommit={(n) => {
              const next = n > 0 ? n : null;
              setRate(next);
              edit({ kind: "quantity", planned: qty, ratePerDay: next });
            }}
          />
        </label>
      </div>
      {state.clock && calRow ? (
        <p className="text-muted-foreground" data-testid="effort-working-times">
          Hours follow the working times of {calRow.name}: each day counts its own hours, so a short day
          counts less than {fmtHours(state.hoursPerDay)} h.
        </p>
      ) : null}
      {currentRate ? (
        <p className="text-muted-foreground" data-testid="effort-quantity-note">
          {qty && qtyDays
            ? `${qty} ${task.qty_unit || "qty"} ÷ (${currentRate}/day × ${fmtPct(totalUnits(state.assignments) || 1)}% crew) = ${days(qtyDays)}. The duration follows the quantity and crew size.`
            : "Set a planned quantity under Progress to work out the duration from this rate."}
        </p>
      ) : null}

      <fieldset className="grid gap-1" disabled={disabled}>
        <legend className="text-muted-foreground mb-1 font-medium">When this changes, keep:</legend>
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="When this changes, keep">
          {EFFORT_TYPES.map((t) => (
            <label
              key={t}
              className={cn(
                "cursor-pointer rounded-md border px-2 py-1",
                state.type === t ? "border-primary bg-primary/10 font-semibold" : "hover:bg-muted"
              )}
            >
              <input
                type="radio"
                name={`effort-type-${task.id}`}
                value={t}
                className="sr-only"
                checked={state.type === t}
                onChange={() => edit({ kind: "type", type: t })}
              />
              {EFFORT_KEEP_LABEL[t]}
            </label>
          ))}
        </div>
        <p className="text-muted-foreground">{EFFORT_KEEP_HINT[state.type]}</p>
        <label className="mt-1 flex items-center gap-2">
          <input
            type="checkbox"
            checked={shared}
            disabled={state.type === "fixed_work"}
            onChange={(e) => edit({ kind: "effortDriven", on: e.target.checked })}
          />
          Adding or removing people shares the hours
          {state.type === "fixed_work" ? (
            <span className="text-muted-foreground">(always, when total hours are kept)</span>
          ) : null}
        </label>
      </fieldset>

      {dirty ? (
        <div className="bg-muted/40 grid gap-2 border p-2" role="status" data-testid="effort-preview">
          <p>
            <span className="font-semibold">Preview: </span>
            {durationMoved ? `${days(seed.durationDays)} → ${days(state.durationDays)}` : days(state.durationDays)}
            {" · "}
            {state.workHours !== seed.workHours
              ? `${fmtHours(seed.workHours)} h → ${fmtHours(state.workHours)} h`
              : `${fmtHours(state.workHours)} h`}
            {finishMoves ? (
              <>
                {" · finish "}
                <span data-testid="effort-preview-finish">
                  {formatIsoDate(task.end_date)} → {formatIsoDate(newFinish)}
                </span>
              </>
            ) : null}
          </p>
          {durationMoved && !task.start_date ? (
            <p className="text-muted-foreground">Set a start date to place the new finish.</p>
          ) : null}
          {blockedByLock ? (
            <p role="alert" className="text-destructive">
              This task&apos;s dates are locked, so its duration can&apos;t change. Keep the duration instead.
            </p>
          ) : null}
          {askReason && !blockedByLock ? (
            <label className="grid gap-1">
              <span className="text-muted-foreground font-medium">
                {needsReason
                  ? "Reason for moving the finish (required)"
                  : "Reason for moving the finish (optional until the first baseline)"}
              </span>
              <input
                type="text"
                aria-label="Reason for date change"
                className="border-input bg-background h-8 rounded-md border px-2"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              className="rounded-md"
              disabled={pending || blockedByLock}
              onClick={save}
              data-testid="effort-save"
            >
              {pending ? "Saving…" : "Save resources"}
            </Button>
            <Button type="button" size="sm" variant="outline" className="rounded-md" disabled={pending} onClick={reset}>
              Undo changes
            </Button>
          </div>
        </div>
      ) : error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
