import { internalDailyJob } from "@/lib/persistence/internal-job";
import { runContractClock } from "@/modules/contracts/clock";

export const dynamic = "force-dynamic";

/** Daily contract deadlines clock. */
export function POST(request: Request) {
  return internalDailyJob(request, "contract-clock", ["contract_deadlines", "contract_rules", "project_contracts", "projects", "project_members", "users"], () => runContractClock());
}
