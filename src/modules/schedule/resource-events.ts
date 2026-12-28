/**
 * A resource or a task's assignments changed, or a task was split or joined
 * (detail: { projectId }). The Gantt refetches (load heatmap, pieces).
 */
export const RESOURCES_CHANGED_EVENT = "pm-tu:resources-changed";

/**
 * The what-if draft changed outside the Gantt (detail: { projectId }), e.g. a
 * levelling preview was written, applied or discarded. The Gantt reloads the
 * overlay and turns it on when it moves anything.
 */
export const WHATIF_REFRESH_EVENT = "pm-tu:whatif-refresh";

/** "Look at the Gantt" in a planning dialog: go to the first task the what-if overlay moves. */
export const WHATIF_SHOW_EVENT = "pm-tu:whatif-show";

export function showWhatIfOnGantt(projectId: string) {
  window.dispatchEvent(new CustomEvent(WHATIF_SHOW_EVENT, { detail: { projectId } }));
}
