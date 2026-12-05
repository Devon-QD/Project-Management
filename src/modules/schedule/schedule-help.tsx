"use client";

import { CircleHelp } from "lucide-react";

/** The how-to text, out of the way until asked for. */
export function ScheduleHelp({ canEdit }: { canEdit: boolean }) {
  return (
    <details className="group relative text-xs" data-testid="schedule-help">
      <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
        <CircleHelp className="size-4" aria-hidden />
        <span className="sr-only sm:not-sr-only">How to use</span>
      </summary>
      <div className="bg-popover text-popover-foreground absolute top-6 left-0 z-50 w-[min(28rem,calc(100vw-2rem))] space-y-1.5 border p-3 shadow-md">
        <p>Tasks, subtasks and procurement phases A–H on one timeline. Dependencies drive the critical path (★).</p>
        <p>Hover a bar for details; click it to open the task.</p>
        {canEdit ? (
          <p>
            Drag a bar to move it (duration kept), or drag its left or right end to change only the start
            or finish. Each change asks for a reason.
          </p>
        ) : null}
        <p>Click a number in the summary strip to show just those tasks. Grey underline = baseline; red +Nd = slip.</p>
      </div>
    </details>
  );
}
