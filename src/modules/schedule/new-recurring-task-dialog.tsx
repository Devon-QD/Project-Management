"use client";

import { useEffect, useState } from "react";

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getNewRecurrenceSetupAction } from "@/modules/schedule/recurrence-actions";
import { RecurrenceEditor, type RecurrenceSaved } from "@/modules/schedule/recurrence-editor";

type Setup = Extract<Awaited<ReturnType<typeof getNewRecurrenceSetupAction>>, { ok: true }>;

/**
 * "New recurring task" on the schedule: a summary task plus its
 * occurrences, previewed (holiday moves explained) before anything is made.
 */
export function NewRecurringTaskDialog({
  projectId,
  open,
  onOpenChange,
  onCreated,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (res: RecurrenceSaved) => void;
}) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(null);
    void getNewRecurrenceSetupAction(projectId)
      .then((res) => {
        if (!live) return;
        if (res.ok) setSetup(res);
        else setError(res.error);
      })
      .catch(() => {
        if (live) setError("Could not load the project calendar. Check your connection.");
      });
    return () => {
      live = false;
    };
  }, [open, projectId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        scrollable
        className="w-[min(52rem,100%)] max-w-none rounded-md sm:max-w-none"
        data-testid="new-recurring-dialog"
      >
        <DialogHeader>
          <DialogTitle>New recurring task</DialogTitle>
          <DialogDescription>
            A summary task with one subtask per occurrence. Each occurrence is a normal task you can assign, start and
            comment on.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {error ? (
            <p className="text-destructive text-sm">{error}</p>
          ) : !setup ? (
            <p className="text-muted-foreground text-sm">Loading…</p>
          ) : !setup.canEdit ? (
            <p className="text-muted-foreground text-sm">You can view this schedule but not add tasks to it.</p>
          ) : (
            <RecurrenceEditor
              key={open ? "open" : "closed"}
              projectId={projectId}
              recurrence={null}
              resources={setup.resources}
              today={setup.today}
              calendarName={setup.calendarName}
              onCancel={() => onOpenChange(false)}
              onSaved={(res) => {
                onOpenChange(false);
                onCreated(res);
              }}
            />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
