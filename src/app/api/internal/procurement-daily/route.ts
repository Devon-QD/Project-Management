import { internalDailyJob } from "@/lib/persistence/internal-job";
import { PROCUREMENT_DAILY_COLLECTIONS, runProcurementDaily } from "@/modules/procurement/notify";

export const dynamic = "force-dynamic";

/** Late deliveries and approvals nobody decided. */
export function POST(request: Request) {
  return internalDailyJob(request, "procurement-daily", PROCUREMENT_DAILY_COLLECTIONS, () => runProcurementDaily());
}
