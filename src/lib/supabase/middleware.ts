import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import {
  CLIENT_IP_HEADER,
  CLIENT_UA_HEADER,
  extractClientIp,
  extractUserAgent,
  REQUEST_ID_HEADER,
  supabaseForwardHeaders,
} from "@/lib/request-context";

/**
 * Session refresh + IP/UA header normalization for the edge middleware.
 * Auth redirects land in Phase 1 — this only keeps the session fresh and
 * ensures downstream server code sees stable client IP / UA headers.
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

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Allow the app shell to boot before env is configured (e.g. first clone).
  if (!url || !anonKey) {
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

  // Touches the session so cookies stay fresh. Do not add logic between
  // createServerClient and getUser — see @supabase/ssr Next.js guide.
  await supabase.auth.getUser();

  supabaseResponse.headers.set(REQUEST_ID_HEADER, requestId);
  return supabaseResponse;
}
