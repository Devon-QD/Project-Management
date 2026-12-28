import { NAV_START_EVENT } from "@/components/layout/nav-nudge";

/**
 * Browser Sentry, loaded only when NEXT_PUBLIC_SENTRY_DSN is set at build
 * time. Without a DSN the SDK stays out of every page's JavaScript.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

let transitionStart: ((href: string, navigationType: string) => void) | undefined;

if (dsn) {
  void import("@sentry/nextjs").then((Sentry) => {
    Sentry.init({
      dsn,
      environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
      tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
    });
    transitionStart = Sentry.captureRouterTransitionStart;
  });
}

export function onRouterTransitionStart(href: string, navigationType: string) {
  transitionStart?.(href, navigationType);
  // Every page change (link, router.push, Back): NavProgress sees it through.
  window.dispatchEvent(new Event(NAV_START_EVENT));
}
