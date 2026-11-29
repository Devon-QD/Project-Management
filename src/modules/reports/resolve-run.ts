import { connection } from "next/server";

import { reloadSqlCollections } from "@/lib/persistence/sync";
import { getRun } from "@/modules/reports/store";

const REPORT_RUN_KEYS = new Set(["report_runs"]);
const MISS_RELOADS = 4;

/**
 * Cluster workers cache report_runs in RAM. After generate on worker A, the
 * next GET may land on worker B before LISTEN reloads (report_runs has no
 * live topic). Never remember a miss — force SQL so ReportRunPending does
 * not hard-reload forever.
 */
export async function resolveLiveReportRun(id: string) {
  await connection();
  let hit = getRun(id);
  if (hit) return hit;
  for (let i = 0; i < MISS_RELOADS; i++) {
    await reloadSqlCollections(REPORT_RUN_KEYS, { force: true });
    hit = getRun(id);
    if (hit) return hit;
    if (i < MISS_RELOADS - 1) {
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
  return null;
}
