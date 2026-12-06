"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePendingAction } from "@/hooks/use-pending-action";
import { saveBaselineAction } from "@/modules/schedule/actions";
import { BASELINE_SLOTS, baselineSlotLabel, type Baseline } from "@/modules/schedule/baselines-shared";

/**
 * Save baseline (1.38), as Project's Set Baseline: a name, and which of
 * Project's numbered baselines it is (Baseline, Baseline 1–10) for a
 * Microsoft Project export. Each task's dates, duration, work and cost are
 * kept, and the cost by day.
 */
export function SaveBaselineDialog({
  open,
  onOpenChange,
  projectId,
  baselines,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  baselines: readonly Pick<Baseline, "id" | "name" | "slot">[];
  onSaved: (baseline: Baseline) => void;
}) {
  const [name, setName] = useState("");
  const [slot, setSlot] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = usePendingAction();
  const fallbackName = `Baseline ${baselines.length + 1}`;
  const holder = (n: number) => baselines.find((b) => b.slot === n);

  function submit() {
    setError(null);
    start(async () => {
      const res = await saveBaselineAction(projectId, name.trim() || fallbackName, slot === "" ? null : Number(slot));
      if (!res.ok) {
        setError(res.message);
        return;
      }
      onSaved(res.baseline);
      setName("");
      setSlot("");
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-sm sm:max-w-md" data-testid="save-baseline-dialog">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Save baseline</DialogTitle>
            <DialogDescription>
              Keeps each task&apos;s dates, duration, work and cost as they are now, and the cost by day, to compare
              slips and spend against. Earned value measures against the newest baseline.
            </DialogDescription>
          </DialogHeader>
          <label className="grid gap-1 text-sm">
            Name
            <input
              type="text"
              aria-label="Baseline name"
              autoFocus
              maxLength={120}
              value={name}
              placeholder={fallbackName}
              onChange={(e) => setName(e.target.value)}
              className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Microsoft Project baseline
            <select
              aria-label="Microsoft Project baseline"
              data-testid="save-baseline-slot"
              value={slot}
              onChange={(e) => setSlot(e.target.value)}
              className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
            >
              <option value="">Not numbered</option>
              {BASELINE_SLOTS.map((n) => {
                const taken = holder(n);
                return (
                  <option key={n} value={String(n)}>
                    {baselineSlotLabel(n)}
                    {taken ? ` (replaces “${taken.name}”)` : ""}
                  </option>
                );
              })}
            </select>
            <span className="text-muted-foreground text-xs">
              A Microsoft Project export writes numbered baselines as Baseline, Baseline 1, … Baseline 10. A number in
              use moves to this one; the older baseline is kept, unnumbered.
            </span>
          </label>
          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" size="sm" variant="outline" className="rounded-sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="rounded-sm" disabled={pending} data-testid="save-baseline-submit">
              Save baseline
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
