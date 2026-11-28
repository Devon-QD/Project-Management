import { inngest } from "@/inngest/client";
import { runOverdueDigest } from "@/modules/tasks/overdue-digest";

/**
 * Daily 07:00 America/Port_of_Spain ≈ 11:00 UTC (AST UTC-4).
 * Idempotent per user per day, so a manual `tasks/overdue-digest.run` event
 * or the local fallback timer never double-sends.
 */
export const overdueDigest = inngest.createFunction(
  {
    id: "task-overdue-digest",
    name: "Daily overdue task digest",
    triggers: [{ cron: "0 11 * * *" }, { event: "tasks/overdue-digest.run" }],
  },
  async ({ step }) => {
    const res = await step.run("run-digest", () => runOverdueDigest());
    return { ok: true, ...res };
  }
);
