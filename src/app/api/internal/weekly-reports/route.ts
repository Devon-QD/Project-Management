import { internalDailyJob } from "@/lib/persistence/internal-job";
import { SQL_SOT_KEYS } from "@/lib/persistence/sync";
import { enabledSchedules, runWeeklySchedule } from "@/modules/reports/runner";

export const dynamic = "force-dynamic";

/** Monday's report for every project that has it switched on. */
export function POST(request: Request) {
  return internalDailyJob(request, "weekly-reports", SQL_SOT_KEYS, async () => {
    let sent = 0;
    let failed = 0;
    for (const schedule of enabledSchedules()) {
      // One project's failure must not stop, or repeat, the others.
      try {
        if ((await runWeeklySchedule(schedule)).ok) sent += 1;
      } catch (err) {
        failed += 1;
        console.error("[weekly-reports] project report failed:", err);
      }
    }
    return { sent, failed };
  });
}
