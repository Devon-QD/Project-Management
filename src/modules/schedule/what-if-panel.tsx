"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import {
  discardWhatIfAction,
  promoteWhatIfAction,
} from "@/modules/schedule/scenario-actions";

export function WhatIfPanel({
  active,
  scenarioId,
  overlayCount,
  onToggle,
  onDiscarded,
  onPromoted,
  canManage,
  hideToggle = false,
  extra,
}: {
  active: boolean;
  scenarioId: string | null;
  overlayCount: number;
  onToggle: () => void;
  onDiscarded: () => void;
  onPromoted: () => void;
  canManage: boolean;
  /** The Gantt toolbar owns the on/off button. */
  hideToggle?: boolean;
  extra?: ReactNode;
}) {
  const [pending, start] = usePendingAction();
  const [reason, setReason] = useState("");

  return (
    <section
      className="space-y-2 border p-3"
      data-whatif-panel
      data-whatif-active={active ? "1" : undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">What-if overlay</h3>
        {extra}
        {hideToggle ? null : <Button
          type="button"
          size="sm"
          variant={active ? "default" : "outline"}
          className="rounded-md"
          data-testid="whatif-toggle"
          disabled={!canManage}
          onClick={onToggle}
        >
          {active ? "What-if on" : "What-if"}
        </Button>}
      </div>
      <p className="text-muted-foreground text-xs">
        Compare a scenario on the Gantt without moving stored dates. Promote
        writes through the normal date-change path (reason, audit, undo).
      </p>
      {active ? (
        <p className="text-xs" data-testid="whatif-count">
          Overlay on {overlayCount} task{overlayCount === 1 ? "" : "s"}. Stored
          dates unchanged until Promote.
        </p>
      ) : null}
      {active && scenarioId && overlayCount > 0 ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs">
            Promote reason
            <input
              data-testid="whatif-reason"
              className="border-input bg-background h-8 rounded-md border px-2 text-sm"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              placeholder="e.g. Crane delay what-if"
            />
          </label>
          <Button
            type="button"
            size="sm"
            className="rounded-md"
            data-testid="whatif-promote"
            disabled={pending || !reason.trim()}
            onClick={() =>
              start(async () => {
                const res = await promoteWhatIfAction({
                  scenarioId,
                  reason: reason.trim(),
                });
                if (!res.ok) toast.error(res.error);
                else {
                  toast.success(`Promoted ${res.promoted} task(s)`);
                  onPromoted();
                }
              })
            }
          >
            Promote
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            data-testid="whatif-discard"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await discardWhatIfAction(scenarioId);
                onDiscarded();
              })
            }
          >
            Discard
          </Button>
        </div>
      ) : null}
    </section>
  );
}
