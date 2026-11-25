"use client";

import { toast } from "sonner";

/** Show an undo toast for reversible actions (SPEC §7.3). */
export function showUndoToast(
  message: string,
  onUndo: () => void,
  options?: { durationMs?: number }
) {
  return toast(message, {
    duration: options?.durationMs ?? 5000,
    action: {
      label: "Undo",
      onClick: onUndo,
    },
  });
}
