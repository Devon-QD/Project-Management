import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type SkeletonBlockProps = {
  rows?: number;
  className?: string;
};

/** Page / panel loading skeleton (SPEC: every screen has a skeleton). */
export function SkeletonBlock({ rows = 4, className }: SkeletonBlockProps) {
  return (
    <div
      className={cn("space-y-3", className)}
      aria-busy="true"
      aria-live="polite"
    >
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}
