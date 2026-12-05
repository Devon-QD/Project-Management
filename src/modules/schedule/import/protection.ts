/**
 * Match-mode field protection for schedule re-import (audit P0 / brief §9).
 *
 * Never auto-wipe in-app attachments or hard-locked rows. Schedule field
 * updates on locked / time-bar / contract tasks are skipped. Removals of
 * tasks that carry comments, documents, or procurement links require an
 * explicit confirm; locked/contract/time-bar tasks are never removed.
 */

import { documentsForTask } from "@/modules/documents/store";
import { listPackages } from "@/modules/procurement/packages/store";
import { listPoTaskLinks, listPOs } from "@/modules/procurement/store";
import { listComments, type Task } from "@/modules/tasks/store";

/** Diff / apply field keys that schedule import may change. */
export const SCHEDULE_DIFF_FIELDS = [
  "name",
  "dates",
  "duration",
  "progress",
  "dependencies",
  "resources",
  "wbs",
  "milestone",
  "constraint",
  "deadline",
  "notes",
] as const;
export type ScheduleDiffField = (typeof SCHEDULE_DIFF_FIELDS)[number];

export const PROTECTION_REASONS = [
  "comments",
  "documents",
  "procurement",
  "contract",
  "date_locked",
  "time_bar",
  "auto_generated",
] as const;
export type ProtectionReason = (typeof PROTECTION_REASONS)[number];

/**
 * Documented matrix for Agent C UI + reports.
 * `neverWipe` = entities that match-mode must leave intact on update.
 * `skipScheduleUpdate` = reasons that block applying schedule field changes.
 * `blockRemoval` = reasons that hard-block soft-delete (even with confirm).
 * `confirmRemoval` = reasons that allow delete only when `confirmRemovals`.
 */
export const FIELD_PROTECTION_MATRIX = {
  neverWipe: [
    "comments",
    "documents",
    "procurement_links",
    "contract_id",
    "checklist",
    "ball_in_court",
    "date_locked",
    "is_time_bar",
  ] as const,
  skipScheduleUpdate: [
    "date_locked",
    "time_bar",
    "contract",
    "auto_generated",
  ] as const satisfies readonly ProtectionReason[],
  blockRemoval: [
    "date_locked",
    "time_bar",
    "contract",
    "auto_generated",
  ] as const satisfies readonly ProtectionReason[],
  confirmRemoval: [
    "comments",
    "documents",
    "procurement",
  ] as const satisfies readonly ProtectionReason[],
  /** Human labels for wizard / Centre copy. */
  labels: {
    comments: "Task comments",
    documents: "Linked documents",
    procurement: "Procurement package or PO links",
    contract: "Contract-linked / auto-generated task",
    date_locked: "Date-locked task",
    time_bar: "Time-bar task",
    auto_generated: "Auto-generated task",
  } as const satisfies Record<ProtectionReason, string>,
} as const;

export type TaskProtection = {
  reasons: ProtectionReason[];
  /** Skip applying schedule field updates from the file. */
  skipScheduleUpdate: boolean;
  /** Soft-delete is refused even with confirmRemovals. */
  blockRemoval: boolean;
  /** Soft-delete needs confirmRemovals=true. */
  confirmRemoval: boolean;
};

function hasProcurementLinks(projectId: string, taskId: string): boolean {
  if (listPackages(projectId).some((p) => p.task_id === taskId)) return true;
  const poIds = new Set(
    listPOs({ project_id: projectId }).map((po) => po.id)
  );
  return listPoTaskLinks().some(
    (l) => l.task_id === taskId && poIds.has(l.po_id)
  );
}

/** Inspect in-app attachments + hard locks for a live task. */
export function inspectTaskProtection(
  projectId: string,
  task: Task
): TaskProtection {
  const reasons: ProtectionReason[] = [];
  if (listComments(task.id).length > 0) reasons.push("comments");
  if (documentsForTask(projectId, task.id).length > 0) reasons.push("documents");
  if (hasProcurementLinks(projectId, task.id)) reasons.push("procurement");
  if (task.contract_id) reasons.push("contract");
  if (task.date_locked) reasons.push("date_locked");
  if (task.is_time_bar) reasons.push("time_bar");
  if (task.auto_generated) reasons.push("auto_generated");

  const skipScheduleUpdate = FIELD_PROTECTION_MATRIX.skipScheduleUpdate.some(
    (r) => reasons.includes(r)
  );
  const blockRemoval = FIELD_PROTECTION_MATRIX.blockRemoval.some((r) =>
    reasons.includes(r)
  );
  const confirmRemoval =
    !blockRemoval &&
    FIELD_PROTECTION_MATRIX.confirmRemoval.some((r) => reasons.includes(r));

  return {
    reasons,
    skipScheduleUpdate,
    blockRemoval,
    confirmRemoval,
  };
}

/** Whether a removal change may proceed under the given confirm flag. */
export function canApplyRemoval(
  protection: TaskProtection,
  confirmRemovals: boolean
): { ok: true } | { ok: false; reason: string } {
  if (protection.blockRemoval) {
    const hit =
      protection.reasons.find((r) =>
        (FIELD_PROTECTION_MATRIX.blockRemoval as readonly string[]).includes(r)
      ) ?? "protected";
    return {
      ok: false,
      reason: `Removal blocked (${FIELD_PROTECTION_MATRIX.labels[hit as ProtectionReason] ?? hit}).`,
    };
  }
  if (protection.confirmRemoval && !confirmRemovals) {
    return {
      ok: false,
      reason:
        "Removal needs confirmRemovals — task has comments, documents, or procurement links.",
    };
  }
  return { ok: true };
}
