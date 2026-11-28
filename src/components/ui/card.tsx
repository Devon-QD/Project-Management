import { cn } from "@/lib/utils";

/** Square radius — sibling square-cards agent owns this; do not reintroduce rounded-lg. */
export const floatRadiusClass = "rounded-none";

/** Resting elevation — soft neutral grey (zinc), not steel-navy / colored glow. */
export const floatElevationClass =
  "shadow-[0_1px_2px_rgba(24,24,27,0.06),0_8px_24px_rgba(24,24,27,0.08)]";

/** Hover elevation — one step above resting; grey only. */
export const floatHoverElevationClass =
  "shadow-[0_2px_4px_rgba(24,24,27,0.1),0_14px_32px_rgba(24,24,27,0.14)]";

/**
 * Soft hover lift for float cards — uses `.soft-hover` motion tokens
 * (`--motion-duration` / `--motion-ease`) plus lift / wash / grey elev.
 * Tags sibling `.panel-float-hover` when present.
 * Hover shadow literal must stay complete for Tailwind scan; dark uses CSS vars.
 */
export const floatHoverClass =
  "panel-float-hover soft-hover hover:-translate-y-px hover:bg-muted/30 hover:shadow-[0_2px_4px_rgba(24,24,27,0.1),0_14px_32px_rgba(24,24,27,0.14)]";

/**
 * Soft-elevated float — square corners, grey elevation, rectangular panel.
 * Also tags sibling `.panel-float` so globals elevation vars apply (incl. dark).
 */
export const floatSurfaceClass =
  "panel-float rounded-none border border-border bg-card/90 shadow-[0_1px_2px_rgba(24,24,27,0.06),0_8px_24px_rgba(24,24,27,0.08)] backdrop-blur-[20px]";

/**
 * Dense Monday-style padding — tags sibling `.panel-dense` (globals.css
 * components layer) and repeats p-3 / sm:p-4 so Tailwind scan stays complete.
 */
export const densePadClass = "panel-dense p-3 sm:p-4";

/**
 * Footer / action row for Save (and similar) inside a float panel.
 * Spacing lives on `.form-actions` in globals.css so marker-only markup
 * and TSX callers share one rhythm — button is not flush to the card edge.
 */
export const formActionsClass = "form-actions";

/** Recessed board lane — tags sibling `.surface-mica` when present. */
export const micaLaneClass =
  "surface-mica rounded-none border border-border bg-muted/50 backdrop-blur-[18px]";

/** Dense list row hover — tags sibling `.board-row` when present. */
export const boardRowClass =
  "board-row hover:bg-muted/50 border-border border-b";

type CardProps = React.ComponentProps<"div"> & {
  /** Dense Monday-style padding. */
  dense?: boolean;
  /** Soft hover lift / wash (KPI, settings, interactive panels). */
  interactive?: boolean;
};

/**
 * Floating soft-elevated surface — square corners, grey elevation.
 * No left color accent rails (coord with accent-strip removal).
 */
export function Card({
  className,
  dense = false,
  interactive = false,
  ...props
}: CardProps) {
  return (
    <div
      data-slot="card"
      className={cn(
        floatSurfaceClass,
        dense && densePadClass,
        interactive && floatHoverClass,
        className
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn("mb-3 flex items-start justify-between gap-3", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.ComponentProps<"h3">) {
  return (
    <h3
      data-slot="card-title"
      className={cn(
        "font-heading text-foreground text-base font-semibold",
        className
      )}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="card-description"
      className={cn("text-muted-foreground mt-0.5 text-xs", className)}
      {...props}
    />
  );
}

export function CardContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn(className)} {...props} />;
}

/** Save / action row — same spacing as `.form-actions` on settings panels. */
export function CardFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(formActionsClass, className)}
      {...props}
    />
  );
}
