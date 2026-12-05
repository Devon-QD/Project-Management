import { type NextRequest } from "next/server";

import { runtimePublicUrl } from "@/lib/install/config";

/**
 * Build an absolute URL that keeps the browser's request host.
 * Next's `request.nextUrl` can surface `localhost` even when the client
 * hit `127.0.0.1` (e.g. NEXT_PUBLIC_APP_URL=http://localhost:3000), which
 * drops host-only session cookies mid-redirect (MFA pending → /login).
 *
 * A hosted install sets `PM_TU_PUBLIC_URL`; redirects then always go to that
 * origin, so a forged Host / X-Forwarded-Host cannot send people elsewhere.
 */
export function requestOriginUrl(
  request: NextRequest,
  pathname: string,
  searchParams?: Record<string, string>
): URL {
  const configured = runtimePublicUrl();
  const url = configured
    ? new URL(pathname, new URL(configured).origin)
    : new URL(pathname, headerOrigin(request, request.nextUrl));
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      url.searchParams.set(key, value);
    }
  }
  // Drop any search inherited from a bare pathname edge case.
  if (!searchParams) {
    url.search = "";
  }
  return url;
}

/** `proto://host` from the forwarded / Host headers, else the request URL. */
function headerOrigin(request: Request, fallback: URL): string {
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    fallback.host;
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (fallback.protocol ? fallback.protocol.replace(/:$/, "") : "http");
  return `${proto}://${host}`;
}

/**
 * Public origin behind Caddy. Next's `request.url` is the cluster bind
 * (`https://0.0.0.0:3000`) which Safari cannot load. `PM_TU_PUBLIC_URL`
 * wins when set.
 */
export function originFromRequest(request: Request): URL {
  const configured = runtimePublicUrl();
  if (configured) return new URL(new URL(configured).origin);
  return new URL(headerOrigin(request, new URL(request.url)));
}

const APP_HOME = "/projects";

/** Same-origin path only — login `next` must not become an open redirect. */
export function safeNextPath(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s.startsWith("/") || s.startsWith("//") || s.includes("\\")) return APP_HOME;
  if (s.includes("://")) return APP_HOME;
  if (s === "/") return APP_HOME;
  return s;
}
