import { readFileSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// package.json `version` is the single source; `npm run prod:restart` bumps the patch before each build.
const { version: appVersion } = JSON.parse(
  readFileSync(path.join(process.cwd(), "package.json"), "utf8")
) as { version: string };

function actionOrigins(): string[] {
  const fromUrl = (() => {
    const raw = process.env.NEXT_PUBLIC_APP_URL;
    if (!raw) return [];
    try {
      return [new URL(raw).hostname];
    } catch {
      return [];
    }
  })();
  const fromEnv = (process.env.PM_TU_ACTION_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // Site hosts / LAN IPs come from NEXT_PUBLIC_APP_URL and
  // PM_TU_ACTION_ORIGINS (comma-separated) — never hard-coded here.
  return [...new Set(["127.0.0.1", "localhost", ...fromUrl, ...fromEnv])];
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_APP_BUILD_YEAR: String(new Date().getFullYear()),
  },
  // `npm run dev` sets PM_TU_DIST_DIR=.next-dev so it never rewrites the prod build.
  distDir: process.env.PM_TU_DIST_DIR || ".next",
  // Next otherwise rewrites 127.0.0.1/[::1] in middleware redirect Locations to
  // `localhost`, which drops host-only session cookies (and can land on a
  // different server bound to ::1).
  skipMiddlewareUrlNormalize: true,
  async redirects() {
    return [
      {
        source: "/import-export",
        destination: "/settings/import-export",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/projects",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/projects/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/my-work",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/inbox",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
      {
        source: "/account/sessions",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
  // PGlite ships WASM + data files resolved at runtime; bundling breaks them.
  // Playwright (report PDF) resolves its browser binaries at runtime too.
  serverExternalPackages: ["@electric-sql/pglite", "pg", "playwright", "playwright-core"],
  // Document / photo / import uploads go through server actions (25 MB cap in lib/files).
  experimental: {
    // Build workers. Next defaults to one per CPU less one (15 on the
    // server), and that many no longer fit host-guard's 8 GiB builder:
    // the 1.17.0 build ran out of memory. Four keep the build well inside it.
    cpus: 4,
    staleTimes: {
      dynamic: 0,
      static: 0,
    },
    serverActions: {
      bodySizeLimit: "30mb",
      allowedOrigins: actionOrigins(),
    },
    middlewareClientMaxBodySize: "30mb",
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: true,
  widenClientFileUpload: true,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
});
