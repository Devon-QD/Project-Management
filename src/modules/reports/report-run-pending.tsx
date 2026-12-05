"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { acquireLiveHold } from "@/components/live/live-hold";

const MAX_SOFT_REFRESHES = 6;
const REFRESH_MS = 500;

/**
 * Cluster workers cache report_runs in RAM. After generate, the next GET may
 * land on a worker that has not reloaded yet — never show a different run.
 * Soft-refresh a few times under a live hold; do not hard-reload forever
 * (that blocked idle SoT eviction and looped).
 */
export function ReportRunPending({ runId }: { runId: string }) {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    setGaveUp(false);
    const release = acquireLiveHold();
    let attempts = 0;
    let timer: number | null = null;
    let released = false;
    const releaseNow = () => {
      if (released) return;
      released = true;
      release();
    };

    const tick = () => {
      attempts += 1;
      if (attempts > MAX_SOFT_REFRESHES) {
        setGaveUp(true);
        releaseNow();
        return;
      }
      router.refresh();
      timer = window.setTimeout(tick, REFRESH_MS);
    };
    timer = window.setTimeout(tick, 200);

    return () => {
      if (timer != null) window.clearTimeout(timer);
      releaseNow();
    };
  }, [runId, router]);

  return (
    <p className="text-muted-foreground text-sm" data-testid="report-run-pending">
      {gaveUp
        ? "Snapshot is not available on this server yet. Try Generate again or pick another saved report."
        : "Loading snapshot…"}
    </p>
  );
}
