import { internalDailyJob } from "@/lib/persistence/internal-job";
import {
  DIGEST_COLLECTIONS,
  runNotificationDigest,
} from "@/modules/notifications/digest";

export const dynamic = "force-dynamic";

/** Notification digest email (1.54.0). */
export function POST(request: Request) {
  return internalDailyJob(request, "notification-digest", DIGEST_COLLECTIONS, () => runNotificationDigest());
}
