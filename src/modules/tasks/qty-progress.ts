import type { Task } from "@/modules/tasks/store";

export function progressFromQty(
  planned: number | null | undefined,
  measured: number | null | undefined
): number | null {
  if (planned == null || planned <= 0) return null;
  const m = measured ?? 0;
  return Math.min(100, Math.max(0, Math.round((m / planned) * 100)));
}

export function effectiveProgress(
  task: Pick<Task, "progress" | "status" | "qty_planned" | "qty_measured">
): number {
  if (task.status === "done") return 100;
  return progressFromQty(task.qty_planned, task.qty_measured) ?? task.progress;
}

/** When planned qty is set, % follows measured/planned. Slider writes measured. */
export function applyQtyProgress(
  task: Pick<Task, "progress" | "qty_planned" | "qty_measured">,
  patch: Partial<Task>
): Partial<Task> {
  const planned =
    patch.qty_planned !== undefined ? patch.qty_planned : task.qty_planned;
  const measured =
    patch.qty_measured !== undefined ? patch.qty_measured : task.qty_measured;
  const fromQty = progressFromQty(planned, measured);
  if (fromQty == null) return patch;
  if (
    patch.progress != null &&
    patch.qty_measured === undefined &&
    planned != null &&
    planned > 0
  ) {
    return {
      ...patch,
      qty_measured: Math.round(((planned * patch.progress) / 100) * 1000) / 1000,
      progress: patch.progress,
    };
  }
  return { ...patch, progress: fromQty };
}

export function qtyLabel(
  task: Pick<Task, "qty_planned" | "qty_measured" | "qty_unit">
) {
  if (task.qty_planned == null || task.qty_planned <= 0) return null;
  const unit = task.qty_unit?.trim() || "qty";
  return `${task.qty_measured ?? 0} / ${task.qty_planned} ${unit}`;
}
