import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import {
  isLocalAuthMode,
  unlockAllLocalUsers,
  unlockLocalUser,
} from "@/lib/auth/local-users";
import { dataDir } from "@/lib/persistence/db";

function isLoopbackHost(request: Request): boolean {
  const host = request.headers.get("host") ?? "";
  const h = host.split(":")[0]?.toLowerCase() ?? "";
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]";
}

/**
 * Local-only recovery: clear lockout without an admin session.
 * Requires loopback Host and the same x-backup-token as db-backup.
 * GET /api/dev/unlock?email=d3serv@outlook.com
 * GET /api/dev/unlock?all=1
 */
export async function GET(request: Request) {
  if (!isLocalAuthMode()) {
    return NextResponse.json({ error: "not_local" }, { status: 403 });
  }
  if (!isLoopbackHost(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  let expected: Buffer;
  try {
    expected = fs.readFileSync(path.join(dataDir(), "backup.token"));
  } catch {
    return NextResponse.json({ error: "no token" }, { status: 403 });
  }
  const given = Buffer.from(request.headers.get("x-backup-token") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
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