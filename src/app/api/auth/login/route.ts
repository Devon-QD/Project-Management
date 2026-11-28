import { NextResponse } from "next/server";

import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/constants";
import { authenticateLocalLogin } from "@/lib/auth/local-login";
import { originFromRequest, safeNextPath } from "@/lib/auth/request-url";
import { signSession } from "@/lib/auth/session";
import { extractClientIp, extractUserAgent } from "@/lib/request-context";

export const dynamic = "force-dynamic";

/**
 * Top-level login POST so Safari stores the Secure session cookie.
 * Next.js Server Actions use fetch(); Safari 26 on IP HTTPS often drops
 * those Set-Cookie headers. A 303 document response does not.
 */
export async function POST(request: Request) {
  const formData = await request.formData();
  const result = await authenticateLocalLogin({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    remember: formData.get("remember") === "on",
    ip: extractClientIp(request.headers),
    ua: extractUserAgent(request.headers),
    next: formData.get("next"),
  });

  const origin = originFromRequest(request);
  if (!result.ok) {
    const fail = new URL("/login", origin);
    fail.searchParams.set("error", result.error);
    const next = safeNextPath(formData.get("next"));
    if (next !== "/") fail.searchParams.set("next", next);
    return NextResponse.redirect(fail, 303);
  }

  const dest = new URL(result.next, origin);
  const res = NextResponse.redirect(dest, 303);
  res.cookies.set(
    SESSION_COOKIE,
    await signSession(result.payload),
    sessionCookieOptions(result.payload.exp)
  );
  res.headers.set("Cache-Control", "no-store");
  return res;
}
