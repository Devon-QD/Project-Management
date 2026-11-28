"use client";

import { useEffect } from "react";

/** Cluster workers cache report_runs in RAM. After generate, the next GET
 *  may land on a worker that has not reloaded yet — never show a different run. */
export function ReportRunPending({ runId }: { runId: string }) {
  useEffect(() => {
    const t = window.setTimeout(() => window.location.reload(), 400);
    return () => window.clearTimeout(t);
  }, [runId]);
  return (
    <p className="text-muted-foreground text-sm" data-testid="report-run-pending">
      Loading snapshot…
    </p>
  );
}
