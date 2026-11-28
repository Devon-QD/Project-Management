import { type NextRequest } from "next/server";

/**
 * Build an absolute URL that keeps the browser's request host.
 * Next's `request.nextUrl` can surface `localhost` even when the client
 * hit `127.0.0.1` (e.g. NEXT_PUBLIC_APP_URL=http://localhost:3000), which
 * drops host-only session cookies mid-redirect (MFA pending → /login).
 */
export function requestOriginUrl(
  request: NextRequest,
  pathname: string,
  searchParams?: Record<string, string>
): URL {
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    request.nextUrl.host;
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const protocol =
    forwardedProto ||
    (request.nextUrl.protocol
      ? request.nextUrl.protocol.replace(/:$/, "")
      : "http");

  const url = new URL(pathname, `${protocol}://${host}`);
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

/**
 * Public origin behind Caddy. Next's `request.url` is the cluster bind
 * (`https://0.0.0.0:3000`) which Safari cannot load.
 */
export function originFromRequest(request: Request): URL {
  const fallback = new URL(request.url);
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    fallback.host;
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    fallback.protocol.replace(/:$/, "");
  return new URL(`${proto}://${host}`);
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
