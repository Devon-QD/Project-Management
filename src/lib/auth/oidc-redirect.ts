import { NextResponse } from "next/server";

/** Back to the sign-in page with a message (and where they were going). */
export function loginErrorRedirect(origin: URL, error: string, next: string) {
  const url = new URL("/login", origin);
  url.searchParams.set("error", error);
  if (next && next !== "/") url.searchParams.set("next", next);
  const res = NextResponse.redirect(url, 303);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
