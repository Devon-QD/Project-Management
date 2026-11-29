/**
 * Agent C UI helpers over Agent B's match-diff contract (`diff.ts` / `match-diff.ts`).
 * Client-safe — do not import server stores / protection.ts value exports here
 * (webpack would pull node:crypto into the wizard bundle).
 */

import type {
  ScheduleDiffChange,
  ScheduleImportDiff,
} from "@/modules/schedule/import/diff";

export type {
  ScheduleDiffChange,
  ScheduleDiffKind,
  ScheduleFieldChange,
  ScheduleImportDiff,
} from "@/modules/schedule/import/diff";

/** Mirrors ProtectionReason in protection.ts — keep labels in sync. */
type ProtectionReason =
  | "comments"
  | "documents"
  | "procurement"
  | "contract"
  | "date_locked"
  | "time_bar"
  | "auto_generated";

/** Mirrors FIELD_PROTECTION_MATRIX.labels — keep in sync with protection.ts. */
const PROTECTION_LABELS: Record<ProtectionReason, string> = {
  comments: "Task comments",
  documents: "Linked documents",
  procurement: "Procurement package or PO links",
  contract: "Contract-linked / auto-generated task",
  date_locked: "Date-locked task",
  time_bar: "Time-bar task",
  auto_generated: "Auto-generated task",
};

export function protectionLabel(reason: string): string {
  return (
    PROTECTION_LABELS[reason as ProtectionReason] ?? reason
  );
}

/** Default: accept all non-unchanged rows that are not hard-blocked. */
export function defaultAcceptedIds(diff: ScheduleImportDiff): string[] {
  return diff.changes
    .filter((c) => {
      if (c.kind === "unchanged") return false;
      if (c.kind === "modified" && c.skipScheduleUpdate) return false;
      if (c.kind === "removed" && c.blockRemoval) return false;
      return true;
    })
    .map((c) => c.id);
}

export function selectionHasDestructive(
  diff: ScheduleImportDiff,
  acceptedIds: Iterable<string>
): boolean {
  const set = acceptedIds instanceof Set ? acceptedIds : new Set(acceptedIds);
  return diff.changes.some(
    (c) => set.has(c.id) && c.kind === "removed" && !c.blockRemoval
  );
}

export function selectionNeedsRemovalConfirm(
  diff: ScheduleImportDiff,
  acceptedIds: Iterable<string>
): boolean {
  const set = acceptedIds instanceof Set ? acceptedIds : new Set(acceptedIds);
  return diff.changes.some(
    (c) =>
      set.has(c.id) &&
      c.kind === "removed" &&
      !c.blockRemoval &&
      c.confirmRemoval
  );
}

export function isChangeSelectable(c: ScheduleDiffChange): boolean {
  if (c.kind === "unchanged") return false;
  if (c.kind === "modified" && c.skipScheduleUpdate) return false;
  if (c.kind === "removed" && c.blockRemoval) return false;
  return true;
}

export function fieldValueLabel(value: string | number | null): string {
  if (value == null || value === "") return "—";
  return String(value);
}
