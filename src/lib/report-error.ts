/**
 * Send a client error to Sentry only when a DSN was set at build time.
 * Without one, Sentry's browser SDK (~115 KB gzip) is never downloaded.
 */
export function reportError(error: unknown) {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  void import("@sentry/nextjs").then((Sentry) => Sentry.captureException(error));
}
