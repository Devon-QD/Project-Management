import { runBackupCheck } from "@/lib/backup/alert";
import { internalDailyJob } from "@/lib/persistence/internal-job";

export const dynamic = "force-dynamic";

/** Every morning: tell the Admins when last night's backup failed or never ran. */
export function POST(request: Request) {
  return internalDailyJob(request, "backup-check", ["users", "notifications"], () => runBackupCheck());
}
