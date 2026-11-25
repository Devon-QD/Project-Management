import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";

import {
  extractClientIp,
  extractUserAgent,
  REQUEST_ID_HEADER,
  supabaseForwardHeaders,
} from "@/lib/request-context";
import { getSupabaseAnonKey, getSupabaseUrl } from "@/lib/supabase/env";

/**
 * Server Component / Server Action / Route Handler client (anon + user cookies).
 * Forwards client IP and User-Agent on every request (SPEC §10 / Phase 0.2).
 */
export async function createClient() {
  const cookieStore = await cookies();
  const headerMap = await headers();

  const forward = supabaseForwardHeaders({
    ipAddress: extractClientIp(headerMap),
    userAgent: extractUserAgent(headerMap),
    requestId: headerMap.get(REQUEST_ID_HEADER),
  });

  return createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component where cookies are read-only.
          // Middleware refreshes the session instead.
        }
      },
    },
    global: {
      headers: forward,
    },
  });
}
