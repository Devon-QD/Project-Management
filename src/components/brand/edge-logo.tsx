import { cn } from "@/lib/utils";

/**
 * EdgeProjects mark: a rounded square opened at the top-right corner, a dot
 * in the gap and a single upright inside. Colours come from `currentColor`.
 */
export function EdgeLogo({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path
        d="M21 4H9a5 5 0 0 0-5 5v14a5 5 0 0 0 5 5h14a5 5 0 0 0 5-5V12"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="27" cy="5.5" r="2.4" fill="currentColor" />
      <path d="M14.5 11v10" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

/** Logo on a light tile so the brand colour reads on any sidebar colour. */
export function EdgeLogoTile({
  className,
  size = "md",
  title,
}: {
  className?: string;
  size?: "sm" | "md" | "lg";
  title?: string;
}) {
  return (
    <span
      className={cn(
        "pm-brand-tile inline-flex shrink-0 items-center justify-center rounded-lg bg-white text-[#5b3cf0] shadow-sm",
        size === "sm" ? "size-8" : size === "lg" ? "size-11" : "size-9",
        className
      )}
    >
      <EdgeLogo className={size === "sm" ? "size-5" : size === "lg" ? "size-7" : "size-6"} title={title} />
    </span>
  );
}
