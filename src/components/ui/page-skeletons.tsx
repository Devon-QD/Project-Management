import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading layouts shaped like the real pages, so a click shows the page's
 * outline at once instead of generic bars.
 */

function Busy({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-live="polite" aria-label={label}>
      {children}
    </div>
  );
}

function Toolbar({ buttons = 4 }: { buttons?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Skeleton className="h-8 w-56" />
      <div className="ml-auto flex gap-2">
        {Array.from({ length: buttons }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-24" />
        ))}
      </div>
    </div>
  );
}

function Tiles({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-card space-y-2 border p-3">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-6 w-14" />
        </div>
      ))}
    </div>
  );
}

const BAR_OFFSETS = [4, 10, 18, 22, 30, 36, 44, 48, 56, 60, 64, 70];

export function ScheduleSkeleton() {
  return (
    <Busy label="Loading schedule">
      <Tiles count={5} />
      <Toolbar buttons={5} />
      <div className="bg-card flex border">
        <div className="w-72 shrink-0 space-y-2 border-r p-3">
          {BAR_OFFSETS.map((_, i) => (
            <Skeleton key={i} className="h-4" style={{ width: `${60 + ((i * 17) % 35)}%` }} />
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-2 p-3">
          {BAR_OFFSETS.map((left, i) => (
            <Skeleton
              key={i}
              className="h-4"
              style={{ marginLeft: `${left}%`, width: `${12 + ((i * 7) % 20)}%` }}
            />
          ))}
        </div>
      </div>
    </Busy>
  );
}

export function TableSkeleton({ label = "Loading", rows = 10 }: { label?: string; rows?: number }) {
  return (
    <Busy label={label}>
      <Toolbar />
      <div className="bg-card border">
        <div className="bg-muted/50 flex gap-4 border-b px-3 py-2.5">
          {[40, 14, 14, 12, 10].map((w, i) => (
            <Skeleton key={i} className="h-3" style={{ width: `${w}%` }} />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 border-b px-3 py-3 last:border-b-0">
            <Skeleton className="h-4" style={{ width: `${28 + ((r * 13) % 14)}%` }} />
            <Skeleton className="ml-auto h-4 w-[12%]" />
            <Skeleton className="h-4 w-[12%]" />
            <Skeleton className="h-4 w-[10%]" />
            <Skeleton className="h-4 w-[8%]" />
          </div>
        ))}
      </div>
    </Busy>
  );
}

export function DashboardSkeleton() {
  return (
    <Busy label="Loading dashboard">
      <Tiles count={5} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="bg-card space-y-3 border p-4 lg:col-span-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-56 w-full" />
        </div>
        <div className="bg-card space-y-3 border p-4">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </div>
    </Busy>
  );
}
