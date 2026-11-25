/**
 * Shared ProgressFill tokens — one track height, square edges, bold %.
 * Pairs with grey elevation vars (`--elevation-float-hover`) in globals.
 */

/** Single track height everywhere (tables, KPIs, board, drawer). */
export const PROGRESS_TRACK_H = "h-4";

/** Square edges (prefs) — never pill / soft-round. */
export const PROGRESS_RADIUS = "rounded-none";

/** Extra-bold tabular percent label. */
export const PROGRESS_LABEL =
  "text-sm font-extrabold tabular-nums tracking-tight";

/** Track surface: muted fill, border, soft grey shadow on hover. */
export const PROGRESS_TRACK_CLASS = [
  "border-border bg-muted relative w-full overflow-hidden border",
  PROGRESS_RADIUS,
  PROGRESS_TRACK_H,
  "soft-hover hover:shadow-[var(--elevation-float-hover)]",
].join(" ");

/** Inner fill bar — square, slight top sheen. */
export const PROGRESS_FILL_CLASS = [
  "h-full",
  PROGRESS_RADIUS,
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]",
  "transition-[width] duration-[var(--motion-duration)] ease-[var(--motion-ease)]",
].join(" ");
