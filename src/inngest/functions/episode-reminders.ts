import { inngest } from "@/inngest/client";
import { runEpisodeReminders } from "@/modules/tasks/episode-reminders";

/**
 * At risk / Blocked reminders (1.46.0), daily 07:00 America/Port_of_Spain
 * ≈ 11:00 UTC. Idempotent per episode per day, so a manual
 * `tasks/episode-reminders.run` event or the local fallback timer never
 * double-sends.
 */
export const episodeReminders = inngest.createFunction(
  {
    id: "task-episode-reminders",
    name: "At risk / Blocked reminders",
    triggers: [{ cron: "0 11 * * *" }, { event: "tasks/episode-reminders.run" }],
  },
  async ({ step }) => {
    const res = await step.run("run-reminders", () => runEpisodeReminders());
    return { ok: true, ...res };
  }
);
