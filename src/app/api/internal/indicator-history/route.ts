import { internalDailyJob } from "@/lib/persistence/internal-job";
import { persistenceDb } from "@/lib/persistence/sync";
import { INDICATOR_HISTORY_COLLECTIONS, recordIndicatorHistory } from "@/modules/budget/indicator-history";

export const dynamic = "force-dynamic";

/** Each active project's SPI, SPI(t), CPI… for the day, kept for trends. */
export function POST(request: Request) {
  return internalDailyJob(request, "indicator-history", INDICATOR_HISTORY_COLLECTIONS, async () => {
    const db = persistenceDb();
    return db ? recordIndicatorHistory(db) : { skipped: "no database" };
  });
}
