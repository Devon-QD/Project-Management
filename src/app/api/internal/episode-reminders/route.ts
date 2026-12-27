import { internalDailyJob } from "@/lib/persistence/internal-job";
import {
  EPISODE_REMINDER_COLLECTIONS,
  runEpisodeReminders,
} from "@/modules/tasks/episode-reminders";

export const dynamic = "force-dynamic";

/** At risk / Blocked reminders (1.46.0). */
export function POST(request: Request) {
  return internalDailyJob(request, "episode-reminders", EPISODE_REMINDER_COLLECTIONS, () => runEpisodeReminders());
}
