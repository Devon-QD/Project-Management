import { inngest } from "@/inngest/client";
import { drainEmailQueue, processEmailMessage } from "@/lib/email/send";

export const sendQueuedEmail = inngest.createFunction(
  {
    id: "send-queued-email",
    name: "Send queued email",
    triggers: [
      { event: "email/message.queued" },
      { cron: "*/1 * * * *" },
    ],
  },
  async ({ event, step }) => {
    const id =
      event.name === "email/message.queued" &&
      event.data &&
      typeof event.data === "object" &&
      "id" in event.data
        ? String(event.data.id)
        : null;

    if (id) {
      return step.run("send-one", async () => processEmailMessage(id));
    }
    return step.run("drain-queue", async () => drainEmailQueue(20));
  }
);
