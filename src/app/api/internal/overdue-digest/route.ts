import { internalDailyJob } from "@/lib/persistence/internal-job";
import { runOverdueDigest } from "@/modules/tasks/overdue-digest";

export const dynamic = "force-dynamic";

/** Daily overdue digest. */
export function POST(request: Request) {
  return internalDailyJob(request, "overdue-digest", ["tasks", "task_dependencies", "input_requests", "projects", "project_members", "users", "task_digest_runs", "user_notification_prefs"], () => runOverdueDigest());
}
