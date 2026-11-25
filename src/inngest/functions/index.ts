import { consumeOutbox } from "@/inngest/functions/consume-outbox";
import { helloWorld } from "@/inngest/functions/hello";
import { sendQueuedEmail } from "@/inngest/functions/send-email";

export const functions = [helloWorld, consumeOutbox, sendQueuedEmail];
