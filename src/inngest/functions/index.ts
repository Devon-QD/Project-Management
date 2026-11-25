import { consumeOutbox } from "@/inngest/functions/consume-outbox";
import { helloWorld } from "@/inngest/functions/hello";
import { sendQueuedEmail } from "@/inngest/functions/send-email";
import { weeklyProgressReport } from "@/inngest/functions/weekly-report";

export const functions = [
  helloWorld,
  consumeOutbox,
  sendQueuedEmail,
  weeklyProgressReport,
];
