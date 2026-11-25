import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { SESSION_COOKIE } from "@/lib/auth/constants";
import { verifySession } from "@/lib/auth/session";
import {
  CLIENT_IP_HEADER,
  CLIENT_UA_HEADER,
  extractClientIp,
  extractUserAgent,
  REQUEST_ID_HEADER,
  supabaseForwardHeaders,
} from "@/lib/request-context";

const PUBLIC_PREFIXES = [
  "/login",
  "/portal",
  "/api/health",
  "/api/inngest",
  "/api/v1/health",
  "/api/v1/openapi",
  "/api/dev/unlock",
  "/manifest.webmanifest",
  "/sw.js",
];

function isPublic(pathname: string) {
  return PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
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
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }
    if (session.mfa_required && !session.mfa_ok && !pathname.startsWith("/login/mfa")) {
      const url = request.nextUrl.clone();
      url.pathname = "/login/mfa";
      return NextResponse.redirect(url);
    }
  } else if (
    session &&
    pathname.startsWith("/login") &&
    (!session.mfa_required || session.mfa_ok) &&
    !pathname.startsWith("/login/mfa")
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey || (process.env.AUTH_MODE ?? "local") === "local") {
    supabaseResponse.headers.set(REQUEST_ID_HEADER, requestId);
    return supabaseResponse;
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
  return supabaseResponse;
}
