import { cn } from "@/lib/utils";

/** A person as two letters, with the full name on hover and for readers. */
export function PersonDot({ name, className }: { name: string | null; className?: string }) {
  if (!name) return null;
  const parts = name.trim().split(/\s+/);
  const letters = `${parts[0]?.[0] ?? ""}${parts.length > 1 ? parts[parts.length - 1]![0] : ""}`;
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className={cn(
        "bg-foreground/[0.07] text-foreground inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-semibold uppercase",
        className
      )}
    >
      {letters}
    </span>
  );
}
