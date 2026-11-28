"use client";

import { useEffect, type Dispatch, type SetStateAction } from "react";

import { ProgressFill } from "@/components/progress-fill";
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

export type LoadProgressState<P extends string> = {
  open: boolean;
  phase: P;
  pct: number;
  status: string;
  canCancel: boolean;
};

const IDLE = {
  open: false,
  pct: 0,
  status: "",
  canCancel: true,
} as const;

export function idleLoad<P extends string>(phase: P): LoadProgressState<P> {
  return { ...IDLE, phase };
}

/** Determinate fill toward the current phase cap — same tick as schedule import. */
export function useLoadProgressTick<P extends string>(
  load: LoadProgressState<P>,
  caps: Record<P, number>,
  setLoad: Dispatch<SetStateAction<LoadProgressState<P>>>
) {
  useEffect(() => {
    if (!load.open) return;
    const tick = window.setInterval(() => {
      setLoad((cur) => {
        if (!cur.open) return cur;
        const cap = caps[cur.phase];
        if (cur.pct >= cap) return cur;
        return { ...cur, pct: Math.min(cap, cur.pct + 4) };
      });
    }, 180);
    return () => window.clearInterval(tick);
  }, [load.open, load.phase, caps, setLoad]);
}

type Marker = "import" | "generate";

/**
 * Blocking square frosted progress dialog. Cancel is omitted once
 * `canCancel` is false (irreversible write has started).
 */
export function LoadProgressDialog({
  open,
  status,
  description,
  pct,
  canCancel,
  onCancel,
  label,
  marker,
}: {
  open: boolean;
  status: string;
  description: string;
  pct: number;
  canCancel: boolean;
  onCancel: () => void;
  label: string;
  marker: Marker;
}) {
  const progressAttr =
    marker === "import"
      ? { "data-import-progress": true }
      : { "data-generate-progress": true };
  const cancelAttr =
    marker === "import"
      ? { "data-import-progress-cancel": true }
      : { "data-generate-progress-cancel": true };

  return (
    <Dialog
      open={open}
      modal="trap-focus"
      disablePointerDismissal
      onOpenChange={(v) => {
        if (!v && canCancel) onCancel();
      }}
    >
      <DialogContent
        scrollable
        showCloseButton={false}
        overlayClassName="z-[70] bg-black/40 backdrop-blur-sm"
        viewportClassName="z-[80]"
        className="panel-float border-border bg-card/95 z-[80] rounded-none shadow-[0_8px_32px_rgba(24,24,27,0.2)] backdrop-blur-[20px] sm:max-w-sm"
        {...progressAttr}
      >
        <DialogHeader>
          <DialogTitle>{status || "Working…"}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ProgressFill value={pct} layout="inline" label={label} />
        </DialogBody>
        {canCancel ? (
          <DialogFooter className="rounded-none">
            <Button
              type="button"
              variant="outline"
              className="rounded-none"
              {...cancelAttr}
              onClick={onCancel}
            >
              Cancel
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
