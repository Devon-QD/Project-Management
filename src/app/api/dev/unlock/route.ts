import { NextResponse } from "next/server";

import {
  isLocalAuthMode,
  unlockAllLocalUsers,
  unlockLocalUser,
} from "@/lib/auth/local-users";

/**
 * Local-only recovery: clear lockout without an admin session.
 * GET /api/dev/unlock?email=d3serv@outlook.com
 * GET /api/dev/unlock?all=1
 */
export async function GET(request: Request) {
  if (!isLocalAuthMode()) {
    return NextResponse.json({ error: "not_local" }, { status: 403 });
  }
  const url = new URL(request.url);
  if (url.searchParams.get("all") === "1") {
    const count = unlockAllLocalUsers();
    return NextResponse.json({ ok: true, unlocked: "all", count });
  }
  const email = (url.searchParams.get("email") ?? "d3serv@outlook.com").trim();
  const user = unlockLocalUser(email);
  if (!user) {
    return NextResponse.json({ error: "not_found", email }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    email: user.email,
    status: user.status,
    failed_login_count: user.failed_login_count,
    locked_until: user.locked_until,
  });
}
