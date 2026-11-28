/** Default table share of the Gantt board (40% table / 60% chart). */
export const GANTT_SPLIT_DEFAULT = 0.4;
export const GANTT_SPLIT_MIN = 0.18;
export const GANTT_SPLIT_MAX = 0.72;
export const GANTT_SPLIT_HANDLE_PX = 10;

export function ganttSplitStorageKey(projectId: string): string {
  return `pm-tu:gantt-split:${projectId}`;
}

export function clampGanttSplit(value: number): number {
  if (!Number.isFinite(value)) return GANTT_SPLIT_DEFAULT;
  return Math.min(GANTT_SPLIT_MAX, Math.max(GANTT_SPLIT_MIN, value));
}

export function splitFromPointer(
  clientX: number,
  paneLeft: number,
  paneWidth: number
): number {
  if (!(paneWidth > 0)) return GANTT_SPLIT_DEFAULT;
  return clampGanttSplit((clientX - paneLeft) / paneWidth);
}

function storageAvailable(): boolean {
  return typeof localStorage !== "undefined";
}

export function readGanttSplit(projectId: string): number {
  if (!storageAvailable() || !projectId) return GANTT_SPLIT_DEFAULT;
  try {
    const raw = localStorage.getItem(ganttSplitStorageKey(projectId));
    if (raw == null || raw === "") return GANTT_SPLIT_DEFAULT;
    return clampGanttSplit(Number(raw));
  } catch {
    return GANTT_SPLIT_DEFAULT;
  }
}

export function writeGanttSplit(projectId: string, split: number): void {
  if (!storageAvailable() || !projectId) return;
  try {
    localStorage.setItem(
      ganttSplitStorageKey(projectId),
      clampGanttSplit(split).toFixed(3)
    );
  } catch {
    /* quota / private mode — ignore */
  }
}
