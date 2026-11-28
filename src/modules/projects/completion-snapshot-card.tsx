import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProjectCompletionSnapshot } from "@/modules/projects/complete";

export function CompletionSnapshotCard({
  snapshot,
  projectId,
}: {
  snapshot: ProjectCompletionSnapshot;
  projectId: string;
}) {
  const report = snapshot.last_report;
  return (
    <section
      className={cn(floatSurfaceClass, densePadClass, "max-w-2xl space-y-3")}
      data-testid="completion-snapshot"
    >
      <h3 className="text-sm font-semibold">Completion snapshot</h3>
      <p className="text-muted-foreground text-xs">
        Frozen {formatDate(snapshot.completed_at, { withTime: true })}. The
        project stays openable; photos and documents were not deleted.
      </p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground text-xs">Schedule</dt>
          <dd>
            {snapshot.schedule.pctComplete}% complete · SPI{" "}
            {snapshot.schedule.spi.toFixed(2)} · SV{" "}
            {snapshot.schedule.svDays}d · {snapshot.schedule.doneCount}/
            {snapshot.schedule.taskCount} tasks
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Budget</dt>
          <dd>
            Original {formatMoney(snapshot.budget.original, "TTD", { compact: true })}{" "}
            · Forecast {formatMoney(snapshot.budget.forecast, "TTD", { compact: true })}{" "}
            · Committed {formatMoney(snapshot.budget.committed, "TTD", { compact: true })}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Cost</dt>
          <dd>{formatMoney(snapshot.cost.actual, "TTD", { compact: true })} actual</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Last report</dt>
          <dd>
            {report ? (
              <a
                className="underline"
                href={`/projects/${projectId}/reports?run=${report.id}`}
              >
                {report.title} · {formatDate(report.created_at, { withTime: true })}
              </a>
            ) : (
              "None on file at completion"
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
