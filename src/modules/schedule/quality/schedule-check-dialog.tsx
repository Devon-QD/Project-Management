"use client";

import { useEffect, useState } from "react";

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
import { scheduleCheckAction } from "@/modules/schedule/quality/actions";
import { CheckList } from "@/modules/schedule/quality/check-list";
import type { ScheduleCheckReport } from "@/modules/schedule/quality/types";

/** Gantt: Check schedule. The 14 checks on the schedule as it stands now. */
export function ScheduleCheckDialog({
  projectId,
  open,
  onOpenChange,
  onReveal,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Show a listed task on the Gantt (the dialog closes). */
  onReveal?: (taskId: string) => void;
}) {
  const [report, setReport] = useState<ScheduleCheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = usePendingAction();

  const run = () =>
    start(async () => {
      const res = await scheduleCheckAction(projectId);
      if (res.ok) {
        setReport(res.report);
        setError(null);
      } else setError(res.error);
    });

  useEffect(() => {
    if (open) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per opening
  }, [open, projectId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        scrollable
        className="w-[min(52rem,100%)] max-w-none rounded-md sm:max-w-none"
        data-testid="schedule-check-dialog"
      >
        <DialogHeader>
          <DialogTitle>Schedule check</DialogTitle>
          <DialogDescription>
            The 14-point check owners and planners run on every schedule update (the DCMA 14-point assessment). Open a
            row to see why it matters and which tasks to look at.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {report ? (
            <CheckList
              report={report}
              onReveal={
                onReveal
                  ? (id) => {
                      onOpenChange(false);
                      onReveal(id);
                    }
                  : undefined
              }
            />
          ) : pending ? (
            <p className="text-muted-foreground text-sm">Checking the schedule…</p>
          ) : null}
          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter className="static rounded-b-md">
          <Button type="button" size="sm" variant="outline" className="rounded-md" disabled={pending} onClick={run}>
            {pending && report ? "Checking…" : "Check again"}
          </Button>
          <Button type="button" size="sm" className="rounded-md" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
