import { inngest } from "@/inngest/client";
import { runNotificationDigest } from "@/modules/notifications/digest";

/**
 * Notification digest email (1.54.0), daily 07:00 America/Port_of_Spain
 * ≈ 11:00 UTC. Idempotent per person per day, so a manual
 * `notifications/digest.run` event or the local fallback timer never
 * double-sends.
 */
export const notificationDigest = inngest.createFunction(
  {
    id: "notification-digest",
    name: "Notification digest email",
    triggers: [{ cron: "0 11 * * *" }, { event: "notifications/digest.run" }],
  },
  async ({ step }) => {
    const res = await step.run("run-digest", () => runNotificationDigest());
    return { ok: true, ...res };
  }
);
