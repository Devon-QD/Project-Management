/**
 * The review stored with each schedule import (1.50.0): the schedule is
 * read before the import and again after it, and the comparison and the
 * 14 checks go on the import batch (`schedule_import_batches.update_review`),
 * shown in Import history. Stored, not recomputed, so it stays true after
 * later edits.
 *
 * A failure here never fails the import: the review is left out instead.
 */
import { reviewUpdate } from "@/modules/schedule/quality/review";
import { scheduleSnapshot } from "@/modules/schedule/quality/snapshot";
import type { QualitySnapshot, UpdateReview } from "@/modules/schedule/quality/types";
import { listTasks } from "@/modules/tasks/store";

/** The schedule before an import; null for a project with no tasks yet. */
export function scheduleBeforeImport(projectId: string): QualitySnapshot | null {
  try {
    return listTasks(projectId).length ? scheduleSnapshot(projectId) : null;
  } catch (e) {
    console.warn("[schedule-check] before import:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** The review of an import just applied, as stored on its batch (null if it couldn't be made). */
export function reviewImport(
  projectId: string,
  before: QualitySnapshot | null,
  dataDate: string | null
): UpdateReview | null {
  try {
    const after = scheduleSnapshot(projectId, { statusDate: dataDate, statusDateFrom: "update" });
    return reviewUpdate(before, after);
  } catch (e) {
    console.warn("[schedule-check] after import:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** The figures the import wizard shows when an import is done. */
export type ImportCheckLine = {
  passed: number;
  failed: number;
  applicable: number;
  /** Checks failing now that passed before the import. */
  broke: string[];
  finishShiftDays: number | null;
  actualsChanged: number;
  /** Checks passed before the import, of those that applied; null for a first import. */
  passedBefore: number | null;
  applicableBefore: number | null;
  becameCritical: number;
  leftCritical: number;
  floatEroded: number;
};

export function importCheckLine(review: UpdateReview | null): ImportCheckLine | null {
  if (!review) return null;
  const c = review.checks;
  const before = new Map((review.checksBefore ?? []).map((x) => [x.id, x.status]));
  return {
    passed: c.passed,
    failed: c.failed,
    applicable: c.passed + c.failed,
    broke: c.checks.filter((x) => x.status === "fail" && before.get(x.id) === "pass").map((x) => x.name),
    finishShiftDays: review.checksBefore ? review.finishShiftDays : null,
    actualsChanged: review.actualsChangedCount,
    passedBefore: review.checksBefore ? review.checksBefore.filter((x) => x.status === "pass").length : null,
    applicableBefore: review.checksBefore ? review.checksBefore.filter((x) => x.status !== "na").length : null,
    becameCritical: review.becameCriticalCount,
    leftCritical: review.leftCriticalCount,
    floatEroded: review.floatErodedCount,
  };
}
