import { consumeOutbox } from "@/inngest/functions/consume-outbox";
import { helloWorld } from "@/inngest/functions/hello";

export const functions = [helloWorld, consumeOutbox];
