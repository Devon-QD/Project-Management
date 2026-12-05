"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { LineItemMenu } from "@/components/line-item-menu";
import { ProgressFill } from "@/components/progress-fill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { floatSurfaceClass } from "@/components/ui/card";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  deleteBudgetLineAction,
  setForecastAction,
  upsertBudgetLineAction,
} from "@/modules/budget/actions";

export type BudgetLineView = {
  id: string;
  cost_code_id: string;
  code: string;
  name: string;
  original: number;
  revised: number;
  committed: number;
  actual: number;
  forecast: number;
  available: number;
  /** Cost-loaded schedule cost on this code (resources × rates). */
  scheduleCost: number;
  unbudgeted: boolean;
  deleteBlock: string | null;
  updated_at?: string | null;
};

function moneyString(n: number) {
  return Number.isFinite(n) ? String(n) : "";
}

function parseAmount(raw: string) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/**
 * Schedule cost against the revised budget, in plain words. Nothing when the
 * schedule carries no cost on this code.
 */
export function scheduleVariance(scheduleCost: number, revised: number) {
  if (!(scheduleCost > 0)) return null;
  const diff = Math.round((revised - scheduleCost) * 100) / 100;
  if (diff === 0) return { over: false, text: "Matches the budget" };
  return diff > 0
    ? { over: false, text: `${formatMoney(diff)} under budget` }
    : { over: true, text: `${formatMoney(-diff)} over budget` };
}

function spendPct(actual: number, revised: number) {
  if (revised <= 0) return actual > 0 ? 100 : 0;
  return (actual / revised) * 100;
}

export function BudgetLinesTable({
  projectId,
  lines,
  canEdit,
}: {
  projectId: string;
  lines: BudgetLineView[];
  canEdit: boolean;
}) {
  return (
    <div className={cn(floatSurfaceClass, "overflow-x-auto")}>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="px-3 py-2">Code</th>
            <th className="px-3 py-2">Original</th>
            <th className="px-3 py-2">Revised</th>
            <th className="px-3 py-2">Committed</th>
            <th className="px-3 py-2">Actual</th>
            <th className="px-3 py-2">Forecast</th>
            <th className="px-3 py-2">Available</th>
            <th className="px-3 py-2" title="What the schedule's resources cost on this code (hours × rate in force each day, materials, cost per use), against the revised budget">
              Schedule cost
            </th>
            <th className="px-3 py-2">Spend</th>
            {canEdit ? (
              <th className="px-3 py-2">
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <BudgetLineRow
              key={line.id}
              projectId={projectId}
              line={line}
              canEdit={canEdit && !line.unbudgeted}
              showSave={canEdit}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BudgetLineRow({
  projectId,
  line,
  canEdit,
  showSave,
}: {
  projectId: string;
  line: BudgetLineView;
  canEdit: boolean;
  showSave: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const [original, setOriginal] = useState(moneyString(line.original));
  const [forecast, setForecast] = useState(moneyString(line.forecast));
  const dirty =
    parseAmount(original) !== line.original || parseAmount(forecast) !== line.forecast;

  useEffect(() => {
    if (dirty) return;
    setOriginal(moneyString(line.original));
    setForecast(moneyString(line.forecast));
  }, [line.original, line.forecast, dirty]);

  const overForecast = line.forecast > line.revised;
  const overCommitted = line.committed > line.revised;
  const overActual = line.actual > line.revised;

  function save() {
    const orig = parseAmount(original);
    const fcst = parseAmount(forecast);
    if (orig === null || fcst === null) {
      setError("Enter a non-negative amount.");
      return;
    }
    start(async () => {
      if (orig !== line.original) {
        const fd = new FormData();
        fd.set("project_id", projectId);
        fd.set("cost_code_id", line.cost_code_id);
        fd.set("amount", String(orig));
        if (line.updated_at) fd.set("expected_updated_at", line.updated_at);
        const res = await upsertBudgetLineAction(fd);
        if (!res.ok) {
          if (isConflictResult(res)) setConflictOpen(true);
          setError("message" in res && res.message ? res.message : res.error);
          return;
        }
      }
      if (fcst !== line.forecast) {
        const fd = new FormData();
        fd.set("project_id", projectId);
        fd.set("cost_code_id", line.cost_code_id);
        fd.set("amount", String(fcst));
        if (line.updated_at) fd.set("expected_updated_at", line.updated_at);
        const res = await setForecastAction(fd);
        if (!res.ok) {
          if (isConflictResult(res)) setConflictOpen(true);
          setError("message" in res && res.message ? res.message : res.error);
          return;
        }
      }
      setError(null);
      router.refresh();
    });
  }

  return (
    <tr className="border-b" data-budget-code={line.code}>
      <td className="px-3 py-2">
        <span className="font-mono text-xs">{line.code}</span> {line.name}
        {line.unbudgeted ? (
          <span className="text-destructive ml-2 text-xs font-semibold">
            No budget line
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2">
        {canEdit ? (
          <Input
            type="number"
            min="0"
            step="0.01"
            value={original}
            onChange={(e) => setOriginal(e.target.value)}
            aria-label={`Original ${line.code}`}
            className="w-28 rounded-md text-right tabular-nums"
          />
        ) : (
          formatMoney(line.original)
        )}
      </td>
      <td className="px-3 py-2 tabular-nums">{formatMoney(line.revised)}</td>
      <td
        className={cn(
          "px-3 py-2 tabular-nums",
          overCommitted ? "text-destructive font-semibold" : ""
        )}
      >
        {formatMoney(line.committed)}
      </td>
      <td
        className={cn(
          "px-3 py-2 tabular-nums",
          overActual ? "text-destructive font-semibold" : ""
        )}
      >
        {formatMoney(line.actual)}
      </td>
      <td className="px-3 py-2">
        {canEdit ? (
          <Input
            type="number"
            min="0"
            step="0.01"
            value={forecast}
            onChange={(e) => setForecast(e.target.value)}
            aria-label={`Forecast ${line.code}`}
            className={cn(
              "w-28 rounded-md text-right tabular-nums",
              overForecast ? "text-destructive" : ""
            )}
          />
        ) : (
          <span className={overForecast ? "text-destructive font-semibold" : ""}>
            {formatMoney(line.forecast)}
          </span>
        )}
      </td>
      <td
        className={cn(
          "px-3 py-2 tabular-nums",
          line.available < 0 ? "text-destructive font-semibold" : ""
        )}
      >
        {formatMoney(line.available)}
      </td>
      <ScheduleCostCell line={line} />
      <td className="min-w-36 px-3 py-2">
        <ProgressFill
          value={spendPct(line.actual, line.revised)}
          tone={overActual ? "danger" : overCommitted ? "warning" : "default"}
          layout="inline"
          label={`${line.code} spend`}
        />
      </td>
      {showSave ? (
        <td className="px-3 py-2" data-row-action>
          {canEdit ? (
            <div className="flex items-start gap-1">
              <Button
                type="button"
                size="sm"
                className="rounded-md"
                disabled={pending || !dirty}
                onClick={save}
                aria-label={`Save ${line.code}`}
              >
                {pending ? "Saving…" : "Save"}
              </Button>
              {line.unbudgeted ? null : (
                <LineItemMenu
                  label={line.code}
                  testId="budget-line-menu"
                  canDelete
                  deleteDisabled={pending}
                  onDelete={() => {
                    setError(null);
                    if (line.deleteBlock) setBlockReason(line.deleteBlock);
                    else setConfirmOpen(true);
                  }}
                />
              )}
            </div>
          ) : null}
          {error ? (
            <p className="text-destructive mt-1 text-xs" role="alert">
              {error}
            </p>
          ) : null}
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            title="Delete budget line?"
            description={`“${line.code} ${line.name}” will be removed from this project. This cannot be undone from the UI.`}
            confirmLabel={pending ? "Deleting…" : "Delete"}
            destructive
            loading={pending}
            onConfirm={() => {
              start(async () => {
                const res = await deleteBudgetLineAction(line.id);
                if (!res.ok) {
                  setConfirmOpen(false);
                  setBlockReason(res.error);
                  return;
                }
                setConfirmOpen(false);
                router.refresh();
              });
            }}
          />
          <ConfirmDialog
            open={Boolean(blockReason)}
            onOpenChange={(open) => {
              if (!open) setBlockReason(null);
            }}
            title="Can't delete"
            description={blockReason ?? undefined}
            confirmLabel="OK"
            onConfirm={() => setBlockReason(null)}
          />
          <ConflictDialog
            open={conflictOpen}
            onOpenChange={setConflictOpen}
            entityLabel={line.code}
            onReload={() => router.refresh()}
          />
        </td>
      ) : null}
    </tr>
  );
}

function ScheduleCostCell({ line }: { line: BudgetLineView }) {
  const variance = scheduleVariance(line.scheduleCost, line.revised);
  return (
    <td className="px-3 py-2 tabular-nums" data-schedule-cost={line.scheduleCost}>
      {line.scheduleCost > 0 ? (
        <>
          <span>{formatMoney(line.scheduleCost)}</span>
          {variance ? (
            <span
              className={cn(
                "block text-xs",
                variance.over ? "text-destructive font-semibold" : "text-muted-foreground"
              )}
              data-schedule-variance={variance.over ? "over" : "within"}
            >
              {variance.text}
            </span>
          ) : null}
        </>
      ) : (
        <span className="text-muted-foreground">—</span>
      )}
    </td>
  );
}
