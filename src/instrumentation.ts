import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
    // Refuse an unsafe internet-facing setup before touching the database.
    const { enforceBootGuard } = await import("@/lib/install/boot-guard");
    enforceBootGuard();
    const { startPersistence } = await import("@/lib/persistence/boot");
    await startPersistence();
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
