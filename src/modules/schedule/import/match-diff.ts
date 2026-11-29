/**
 * Public surface for Agent C (wizard / Centre compare step).
 *
 * Pure (store) APIs — use from client-safe wrappers or server actions:
 *   diffScheduleImport(input) → ScheduleImportDiff
 *   applyScheduleDiffSelection(input) → SelectiveApplyResult
 *
 * Server actions (zod → permission → write → audit → flushPersistence):
 *   diffScheduleImportAction
 *   applyScheduleDiffSelectionAction
 *
 * Protection matrix + labels: FIELD_PROTECTION_MATRIX / IMPORT_MATCH_PROTECTION_SUMMARY
 */

export {
  changeIdFor,
  diffScheduleImport,
  type ScheduleDiffChange,
  type ScheduleDiffKind,
  type ScheduleFieldChange,
  type ScheduleImportDiff,
  SCHEDULE_DIFF_KINDS,
} from "@/modules/schedule/import/diff";

export {
  applyScheduleDiffSelection,
  scheduleDiffSelectionSchema,
  DIFF_SELECTION_MODES,
  type DiffSelectionMode,
  type ScheduleDiffSelection,
  type SelectiveApplyResult,
} from "@/modules/schedule/import/selective-apply";

export {
  FIELD_PROTECTION_MATRIX,
  inspectTaskProtection,
  canApplyRemoval,
  SCHEDULE_DIFF_FIELDS,
  PROTECTION_REASONS,
  type ProtectionReason,
  type ScheduleDiffField,
  type TaskProtection,
} from "@/modules/schedule/import/protection";

export { findMatch } from "@/modules/schedule/import/apply";

export { IMPORT_MATCH_PROTECTION_SUMMARY } from "@/modules/schedule/import/types";
