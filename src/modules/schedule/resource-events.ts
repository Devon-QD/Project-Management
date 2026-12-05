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
