import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { SESSION_COOKIE } from "@/lib/auth/constants";
import { requestOriginUrl } from "@/lib/auth/request-url";
import { verifySession } from "@/lib/auth/session";
import {
  CLIENT_IP_HEADER,
  CLIENT_UA_HEADER,
  extractClientIp,
  extractUserAgent,
  REQUEST_ID_HEADER,
  supabaseForwardHeaders,
} from "@/lib/request-context";

const PASSWORD_CHANGE_PATH = "/account/password";

const PUBLIC_PREFIXES = [
  "/login",
  // Single-use invite / reset links (1.26.0): the token is the credential.
  "/set-password",
  "/api/auth/login",
  // Microsoft / Google sign-in (1.43): the signed state cookie and the
  // provider's ID token are the credential.
  "/api/auth/oidc",
  "/api/health",
  // Readiness probe (Docker healthcheck, install.sh): reports only whether
  // Postgres and LISTEN are up. Behind login it redirected, and the probe
  // passed only when the redirect target happened to answer.
  "/api/ready",
  "/api/inngest",
  "/api/v1",
  // Loopback + x-backup-token in route; not unauthenticated unlock.
  "/api/dev/unlock",
  // Token-guarded (data-dir secret file); used by `npm run db:backup`.
  "/api/internal/db-backup",
  // Token-guarded the same way; local fallback for the daily digest cron.
  "/api/internal/overdue-digest",
  // Same backup token as db-backup; local contract-clock tick (boot.ts).
  "/api/internal/contract-clock",
  // Same backup token; first Admin on a new customer install
  // (scripts/ops/new-customer-admin.mjs).
  "/api/internal/setup-admin",
  // Development server only (404 in production) + backup token: e2e reads
  // the email outbox.
  "/api/dev/outbox",
  "/manifest.webmanifest",
  "/sw.js",
];

/** Bust HTML/RSC browser + intermediary caches so soft-nav never mixes builds. */
const HTML_RSC_CACHE_CONTROL =
  "private, no-cache, no-store, max-age=0, must-revalidate";

function isPublic(pathname: string) {
  return PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

function isAppleSafari(ua: string | null) {
  if (!ua) return false;
  return /Safari/i.test(ua) && !/Chrome|CriOS|Android|Edg/i.test(ua);
}

function applyNoStore(response: NextResponse, opts?: { purgeSiteData?: boolean }) {
  response.headers.set("Cache-Control", HTML_RSC_CACHE_CONTROL);
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  // Drop stale SW Cache Storage on login so portfolio isn't stuck without a private window.
  // Only "storage": Chromium blocks the response while wiping the HTTP cache for
  // "cache" (seconds on a full profile), and HTML/RSC are already no-store.
  // Safari 26 can fail the /login document or drop the new session cookie when
  // this header is present — skip it for Apple Safari (Edge/Chrome still wipe).
  if (opts?.purgeSiteData && (process.env.AUTH_MODE ?? "local") === "local") {
    response.headers.set("Clear-Site-Data", "\"storage\"");
  }
  const buildId = process.env.NEXT_PUBLIC_PM_TU_BUILD_ID;
  if (buildId) {
    response.headers.set("X-PM-TU-Build", buildId);
  }
  return response;
}

/**
 * Session refresh + IP/UA header normalization + auth gate.
 */
export async function updateSession(request: NextRequest) {
  const requestId =
    request.headers.get(REQUEST_ID_HEADER) ?? crypto.randomUUID();

  const ipAddress = extractClientIp(request.headers);
  const userAgent = extractUserAgent(request.headers);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);
  if (ipAddress) requestHeaders.set(CLIENT_IP_HEADER, ipAddress);
  if (userAgent) requestHeaders.set(CLIENT_UA_HEADER, userAgent);

  let supabaseResponse = NextResponse.next({
    request: { headers: requestHeaders },
  });

  const pathname = request.nextUrl.pathname;
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await verifySession(token);

  if (!isPublic(pathname)) {
    if (!session) {
      const url = requestOriginUrl(request, "/login", { next: pathname });
      return applyNoStore(NextResponse.redirect(url));
    }
    if (session.mfa_required && !session.mfa_ok && !pathname.startsWith("/login/mfa")) {
      const url = requestOriginUrl(request, "/login/mfa");
      return applyNoStore(NextResponse.redirect(url));
    }
    if (
      session.pwd_change &&
      !pathname.startsWith("/api/") &&
      pathname !== PASSWORD_CHANGE_PATH &&
      !pathname.startsWith("/login")
    ) {
      const url = requestOriginUrl(request, PASSWORD_CHANGE_PATH);
      return applyNoStore(NextResponse.redirect(url));
    }
  } else if (
    session &&
    pathname.startsWith("/login") &&
    (!session.mfa_required || session.mfa_ok) &&
    !pathname.startsWith("/login/mfa")
  ) {
    const url = requestOriginUrl(request, "/");
    return applyNoStore(NextResponse.redirect(url));
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey || (process.env.AUTH_MODE ?? "local") === "local") {
    supabaseResponse.headers.set(REQUEST_ID_HEADER, requestId);
    // Full document loads of /login only — never RSC fetches or the MFA step.
    // (Next strips the RSC header before middleware, so key off Sec-Fetch-Dest.)
    const purgeLogin =
      pathname === "/login" &&
      request.method === "GET" &&
      request.headers.get("sec-fetch-dest") === "document" &&
      !request.nextUrl.searchParams.has("_rsc") &&
      !isAppleSafari(request.headers.get("user-agent"));
    return applyNoStore(supabaseResponse, { purgeSiteData: purgeLogin });
  }

  const forward = supabaseForwardHeaders({
    ipAddress,
    userAgent,
    requestId,
  });

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({
          request: { headers: requestHeaders },
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
    global: {
      headers: forward,
    },
  });

  await supabase.auth.getUser();

  supabaseResponse.headers.set(REQUEST_ID_HEADER, requestId);
  return applyNoStore(supabaseResponse);
}
