import { headers } from "next/headers";
import { after } from "next/server";

import type { SessionPayload } from "@/lib/auth/session";
import {
  REQUEST_ID_HEADER,
  extractClientIp,
  extractUserAgent,
} from "@/lib/request-context";
import { isPersistenceActive } from "@/lib/persistence/state";
import {
  ensureSqlSotHydrated as hydrateSqlSot,
  evictIdleSqlSot,
  flushPersistence,
  hasPendingPersistence,
  pendingLiveUserWrite,
  requestFinished,
  requestStarted,
} from "@/lib/persistence/sync";

/**
 * Schedules a DB flush right after this request, attributed to the signed-in
 * user, so audit_log rows carry the real actor / IP / user agent.
 *
 * Must not await preparePgRequest: login GET/POST and every RSC session read
 * go through getSession() → here. preparePgRequest flushes then reloads the
 * full SQL SoT, which hangs those routes behind live_events / large snapshots.
 * Mutations that need a fresh snapshot call preparePgRequest themselves.
 */
export async function trackRequestForPersistence(
  session: SessionPayload | null
) {
  if (!isPersistenceActive()) return;
  let ip: string | null = null;
  let userAgent: string | null = null;
  let requestId: string | null = null;
  try {
    const h = await headers();
    ip = extractClientIp(h);
    userAgent = extractUserAgent(h);
    requestId = h.get(REQUEST_ID_HEADER);
  } catch {
    return;
  }
  const actor = {
    actor_id: session?.sub ?? null,
    actor_name: session?.full_name ?? null,
    actor_email: session?.email ?? null,
    actor_role: session?.role_name ?? null,
    org_id: session?.org_id ?? null,
    ip,
    user_agent: userAgent,
    session_id: session?.sid ?? null,
    request_id: requestId,
  };
  requestStarted();
  try {
    after(async () => {
      requestFinished();
      if (hasPendingPersistence()) {
        await flushPersistence(actor, { live: pendingLiveUserWrite() });
      }
      evictIdleSqlSot();
    });
  } catch {
    requestFinished();
  }
}

/**
 * Authenticated layouts call this so an idle worker reloads SQL SoT without
 * the flush that hangs login GET/POST. No-op when this worker already holds it.
 */
export async function ensureSqlSotHydrated() {
  await hydrateSqlSot();
}
