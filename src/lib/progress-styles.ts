/**
 * Shared ProgressFill tokens — one slim rounded track, no border (1.56.0).
 */

/** Single track height everywhere (tables, KPIs, board, drawer). */
export const PROGRESS_TRACK_H = "h-1.5";

/** Rounded ends. */
export const PROGRESS_RADIUS = "rounded-full";

/** Tabular percent label. */
export const PROGRESS_LABEL =
  "text-sm font-medium tabular-nums";

/** Track surface. */
export const PROGRESS_TRACK_CLASS = [
  "bg-foreground/10 relative w-full overflow-hidden",
  PROGRESS_RADIUS,
  PROGRESS_TRACK_H,
].join(" ");

/** Inner fill bar. */
export const PROGRESS_FILL_CLASS = [
  "h-full",
  PROGRESS_RADIUS,
  "transition-[width] duration-[var(--motion-duration)] ease-[var(--motion-ease)]",
].join(" ");
