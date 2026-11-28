import { NextResponse } from "next/server";

import { SESSION_COOKIE } from "@/lib/auth/constants";

/** Drops a revoked session cookie, then sends the browser to sign in again. */
export async function GET(request: Request) {
  const url = new URL("/login", request.url);
  url.searchParams.set("signed_out", "revoked");
  const res = NextResponse.redirect(url);
  res.cookies.delete(SESSION_COOKIE);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
