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
  type RequestActor,
  ensureSqlSotHydrated as hydrateSqlSot,
  evictIdleSqlSot,
  flushPersistence,
  hasPendingPersistence,
  pendingLiveUserWrite,
  requestFinished,
  requestStarted,
  streamFinished,
  streamStarted,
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
  let h: Headers;
  try {
    h = await headers();
  } catch {
    return;
  }
  const actor = requestActor(session, h);
  // after() of a live stream runs when the page is closed, maybe hours later.
  if (h.get("accept")?.includes("text/event-stream")) {
    streamStarted();
    try {
      after(streamFinished);
    } catch {
      streamFinished();
    }
    if (hasPendingPersistence()) {
      await flushPersistence(actor, { live: pendingLiveUserWrite(), strict: false });
    }
    return;
  }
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
 * Write what this action changed before it answers (1.57.1). after() runs
 * once the reply has been sent, so the browser's next request could reach
 * another worker before the change was in the database: a sign-out still let
 * the old cookie in, a new file was "Not found". Every action that saves
 * something calls this, or flushPersistence, last; actions-commit.test.ts
 * checks that. A write the database refuses is reported to the person.
 */
export async function commitBeforeReply(session: SessionPayload | null) {
  if (!isPersistenceActive() || !hasPendingPersistence()) return;
  let actor: RequestActor | null = null;
  try {
    actor = requestActor(session, await headers());
  } catch {
    // no request headers (tests, jobs)
  }
  await flushPersistence(actor, { live: pendingLiveUserWrite(), strict: true });
}

function requestActor(session: SessionPayload | null, h: Headers): RequestActor {
  return {
    actor_id: session?.sub ?? null,
    actor_name: session?.full_name ?? null,
    actor_email: session?.email ?? null,
    actor_role: session?.role_name ?? null,
    org_id: session?.org_id ?? null,
    ip: extractClientIp(h),
    user_agent: extractUserAgent(h),
    session_id: session?.sid ?? null,
    request_id: h.get(REQUEST_ID_HEADER),
  };
}

/**
 * Authenticated layouts call this so an idle worker reloads SQL SoT without
 * the flush that hangs login GET/POST. No-op when this worker already holds it.
 */
export async function ensureSqlSotHydrated() {
  await hydrateSqlSot();
}
