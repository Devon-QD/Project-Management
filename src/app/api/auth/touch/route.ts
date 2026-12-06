import { NextResponse } from "next/server";

import {
  DEFAULT_AUTH_POLICY,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth/constants";
import { signSession } from "@/lib/auth/session";
import { slidSessionExpiry } from "@/lib/auth/slide-session";
import { getSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" };

/**
 * Slides the session cookie while someone is active (IdleTimeout, at most
 * once a minute, and "Stay signed in").
 *
 * A route, not a server action (1.45.1): when a server action sets a
 * cookie, Next.js renders the whole current page again and sends it with the
 * reply. On a 25,000-task schedule that was another full schedule render
 * (5 MB) on the first mouse move of every minute, and on the 5,000-task Orion
 * schedule about 2 s of server CPU (found again by the Orion audit, fb8538c).
 */
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ ok: false }, { status: 403, headers: NO_STORE });
  }
  const session = await getSession();
  const exp = session
    ? slidSessionExpiry(session.exp, Math.floor(Date.now() / 1000), DEFAULT_AUTH_POLICY.idle_timeout_minutes)
    : null;
  if (!session || exp == null) {
    return NextResponse.json({ ok: false }, { status: 401, headers: NO_STORE });
  }
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.set(SESSION_COOKIE, await signSession({ ...session, exp }), sessionCookieOptions(exp));
  return res;
}
