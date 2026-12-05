import { inngest } from "@/inngest/client";

/**
 * Skeleton job to prove the Inngest serve route is wired.
 * Real consumers (notifications, digests, KPI snapshots) arrive in Phase 1+.
 */
export const helloWorld = inngest.createFunction(
  {
    id: "hello-world",
    name: "Hello world (skeleton)",
    triggers: [{ event: "app/hello" }],
  },
  async ({ event, step }) => {
    const message = await step.run("compose-message", async () => {
      const who =
        event.data &&
        typeof event.data === "object" &&
        "who" in event.data &&
        event.data.who != null
          ? String(event.data.who)
          : "world";
      return `EdgeProjects Inngest OK · ${who}`;
    });
    return { message };
  }
);
