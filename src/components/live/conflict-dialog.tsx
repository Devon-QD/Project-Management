"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CONFLICT_MESSAGE } from "@/lib/live/types";

type ConflictDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReload: () => void;
  entityLabel?: string;
  description?: string;
};

export function ConflictDialog({
  open,
  onOpenChange,
  onReload,
  entityLabel,
  description,
}: ConflictDialogProps) {
  const what = entityLabel ? ` (${entityLabel})` : "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="panel-float border-border bg-card/95 rounded-none shadow-[0_8px_32px_rgba(24,24,27,0.2)] backdrop-blur-[20px] sm:max-w-md"
        data-testid="conflict-dialog"
      >
        <DialogHeader>
          <DialogTitle className="font-heading">
            Someone else changed this{what}
          </DialogTitle>
          <DialogDescription>
            {description ?? CONFLICT_MESSAGE}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="bg-transparent !rounded-none border-0 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="rounded-none"
            onClick={() => onOpenChange(false)}
          >
            Keep editing
          </Button>
          <Button
            type="button"
            className="rounded-none"
            onClick={() => {
              onReload();
              onOpenChange(false);
            }}
            data-testid="conflict-reload"
          >
            Reload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function isConflictResult(res: {
  ok: false;
  error?: string;
}): boolean {
  return res.error === "conflict";
}
