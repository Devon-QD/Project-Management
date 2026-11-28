import { cookies } from "next/headers";

import { SESSION_COOKIE } from "@/lib/auth/constants";
import type { SessionPayload } from "@/lib/auth/session";
import { verifySession } from "@/lib/auth/session";
import { verifyApiKey } from "@/modules/scale/store";

export type PublicApiAuth =
  | { ok: true; via: "bearer" }
  | { ok: true; via: "session"; session: SessionPayload }
  | { ok: false };

/**
 * Public `/api/v1` auth: Bearer API key first, then a completed local session cookie.
 * Middleware must not 307 these routes to `/login`.
 * Bearer keys are Admin-equivalent for listing (no user to scope).
 */
export async function authorizePublicApi(request: Request): Promise<PublicApiAuth> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token && verifyApiKey(token)) return { ok: true, via: "bearer" };

  const jar = await cookies();
  const session = await verifySession(jar.get(SESSION_COOKIE)?.value);
  if (session && (!session.mfa_required || session.mfa_ok)) {
    return { ok: true, via: "session", session };
  }
  return { ok: false };
}
