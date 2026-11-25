import { inngest } from "@/inngest/client";
import {
  listUnprocessed,
  markFailed,
  markProcessed,
} from "@/lib/events/store";

/**
 * Skeleton consumer: drains local outbox and marks events processed.
 * Later phases fan out to notifications, search index, KPI snapshots.
 */
export const consumeOutbox = inngest.createFunction(
  {
    id: "consume-domain-outbox",
    name: "Consume domain events outbox",
    triggers: [
      { event: "domain/event.emitted" },
      { cron: "*/2 * * * *" },
    ],
  },
  async ({ step }) => {
    const batch = await step.run("load-unprocessed", async () =>
      listUnprocessed(25)
    );

    const results: { id: string; event_key: string; ok: boolean }[] = [];

    for (const event of batch) {
      const ok = await step.run(`handle-${event.id}`, async () => {
        try {
          // Placeholder routing — real handlers register by event_key in 1.13+
          if (!event.event_key) throw new Error("missing event_key");
          markProcessed(event.id);
          return true;
        } catch (err) {
          markFailed(
            event.id,
            err instanceof Error ? err.message : "unknown"
          );
          return false;
        }
      });
      results.push({ id: event.id, event_key: event.event_key, ok });
    }

    return { processed: results.length, results };
  }
);
