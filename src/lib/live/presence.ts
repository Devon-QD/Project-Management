import "server-only";

import type { SessionPayload } from "@/lib/auth/session";
import { fanoutPresence } from "@/lib/live/hub";
import { liveListenHealth } from "@/lib/live/listen";
import {
  PRESENCE_CHANNEL,
  PROJECT_PRESENCE_TYPE,
  othersOnly,
  type PresencePush,
  type ProjectViewer,
} from "@/lib/live/presence-types";
import { persistenceDb } from "@/lib/persistence/sync";

/**
 * "Who else is here" for one record. Rows live in Postgres (shared by every
 * worker), keyed by user + browser tab, and expire after PRESENCE_TTL_S
 * without a heartbeat. Ephemeral: not audited, not in the RAM sync engine.
 */
export const PRESENCE_TTL_S = 40;

export type PresenceViewer = {
  userId: string;
  name: string;
  role: string | null;
  editing: boolean;
};

const ENTITY_TYPES = new Set(["task", "purchase_order", "procurement_package", "contract", "company", "timesheet_week"]);

export function validPresenceEntity(type: string, id: string) {
  return ENTITY_TYPES.has(type) && /^[\w:.-]{1,80}$/.test(id);
}

export async function heartbeatPresence(
  session: SessionPayload,
  input: { tabId: string; entityType: string; entityId: string; editing: boolean; leave?: boolean }
): Promise<PresenceViewer[]> {
  const db = persistenceDb();
  if (!db) return [];
  if (input.leave) {
    await db.query("DELETE FROM user_presence WHERE user_id = $1 AND tab_id = $2", [session.sub, input.tabId]);
    return [];
  }
  await db.query(
    `INSERT INTO user_presence (user_id, tab_id, org_id, user_name, user_role, entity_type, entity_id, editing, seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (user_id, tab_id) DO UPDATE SET
       entity_type = EXCLUDED.entity_type, entity_id = EXCLUDED.entity_id,
       editing = EXCLUDED.editing, user_name = EXCLUDED.user_name,
       user_role = EXCLUDED.user_role, seen_at = now()`,
    [session.sub, input.tabId, session.org_id, session.full_name, session.role_name, input.entityType, input.entityId, input.editing]
  );
  // Cheap opportunistic cleanup (~1 in 20 heartbeats) keeps the table tiny.
  if (Math.random() < 0.05) {
    await db.query(`DELETE FROM user_presence WHERE seen_at < now() - interval '5 minutes'`);
  }
  const res = await db.query<{ user_id: string; user_name: string; user_role: string | null; editing: boolean }>(
    `SELECT user_id, max(user_name) AS user_name, max(user_role) AS user_role, bool_or(editing) AS editing
       FROM user_presence
      WHERE org_id = $1 AND entity_type = $2 AND entity_id = $3 AND user_id <> $4
        AND seen_at > now() - ($5 || ' seconds')::interval
      GROUP BY user_id
      ORDER BY bool_or(editing) DESC, max(user_name)
      LIMIT 12`,
    [session.org_id, input.entityType, input.entityId, session.sub, String(PRESENCE_TTL_S)]
  );
  return res.rows.map((r) => ({ userId: r.user_id, name: r.user_name, role: r.user_role, editing: Boolean(r.editing) }));
}

// ------------------------------------------------- project presence (1.13.0)
//
// One row per browser tab with the project open (entity_type "project",
// tab_id `<tab>-p` so it never collides with the record presence above).
// Joining, changing tab and leaving are single requests; the list goes out
// to everyone on the project over the live stream (`event: presence`). The
// browser's live stream keeps its rows fresh (presence-keepalive.ts), so
// nothing polls. Rows the stream stops touching are swept after the TTL and
// that is pushed too.

/** Sweep project rows not touched for this long (keepalive runs every 20 s). */
export const PROJECT_PRESENCE_SWEEP_S = 45;

/** pg_notify payloads must stay under 8000 bytes. */
const NOTIFY_MAX_BYTES = 7500;

type ViewerRow = {
  user_id: string;
  user_name: string;
  user_role: string | null;
  views: string[] | null;
};

async function projectViewers(
  orgId: string,
  projectId: string
): Promise<ProjectViewer[]> {
  const db = persistenceDb();
  if (!db) return [];
  const res = await db.query<ViewerRow>(
    `SELECT user_id, max(user_name) AS user_name, max(user_role) AS user_role,
            array_agg(DISTINCT view_label) FILTER (WHERE view_label IS NOT NULL) AS views
       FROM user_presence
      WHERE org_id = $1 AND entity_type = $2 AND entity_id = $3
        AND seen_at > now() - ($4 || ' seconds')::interval
      GROUP BY user_id
      ORDER BY max(user_name)
      LIMIT 24`,
    [orgId, PROJECT_PRESENCE_TYPE, projectId, String(PRESENCE_TTL_S)]
  );
  return res.rows.map((r) => ({
    userId: r.user_id,
    name: r.user_name,
    role: r.user_role,
    views: (r.views ?? []).slice(0, 4),
  }));
}

/** Trim the list until the JSON fits a NOTIFY payload. */
export function fitPresencePush(push: PresencePush): string {
  let viewers = push.viewers;
  let json = JSON.stringify({ ...push, viewers });
  while (new TextEncoder().encode(json).length > NOTIFY_MAX_BYTES && viewers.length) {
    viewers = viewers.slice(0, -1);
    json = JSON.stringify({ ...push, viewers });
  }
  return json;
}

/**
 * Send the current list for a project to every open stream: through
 * Postgres NOTIFY when this worker is listening (every worker, this one
 * included, fans it out from the echo), otherwise straight to this
 * worker's streams (PGlite / single process).
 */
export async function pushProjectPresence(orgId: string, projectId: string) {
  const push: PresencePush = {
    orgId,
    projectId,
    viewers: await projectViewers(orgId, projectId),
  };
  const db = persistenceDb();
  if (db?.kind === "pg" && liveListenHealth().listening) {
    try {
      await db.query("SELECT pg_notify($1, $2)", [PRESENCE_CHANNEL, fitPresencePush(push)]);
      return;
    } catch (err) {
      console.warn("[presence] NOTIFY failed:", (err as Error).message);
    }
  }
  fanoutPresence(push);
}

/**
 * This tab is on the project (or moved to another tab of it). Returns the
 * others on the project and tells everyone.
 */
export async function joinProjectPresence(
  session: SessionPayload,
  input: { tabId: string; browserId: string | null; projectId: string; view: string | null }
): Promise<ProjectViewer[]> {
  const db = persistenceDb();
  if (!db) return [];
  await db.query(
    `INSERT INTO user_presence (user_id, tab_id, org_id, user_name, user_role, entity_type, entity_id, editing, view_label, browser_id, seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, $9, now())
     ON CONFLICT (user_id, tab_id) DO UPDATE SET
       org_id = EXCLUDED.org_id, entity_type = EXCLUDED.entity_type, entity_id = EXCLUDED.entity_id,
       user_name = EXCLUDED.user_name, user_role = EXCLUDED.user_role,
       view_label = EXCLUDED.view_label, browser_id = EXCLUDED.browser_id, seen_at = now()`,
    [
      session.sub,
      input.tabId,
      session.org_id,
      session.full_name,
      session.role_name,
      PROJECT_PRESENCE_TYPE,
      input.projectId,
      input.view,
      input.browserId,
    ]
  );
  await pushProjectPresence(session.org_id, input.projectId);
  return othersOnly(await projectViewers(session.org_id, input.projectId), session.sub);
}

/** This tab left the project (closed, hidden a while, or went elsewhere). */
export async function leaveProjectPresence(
  session: SessionPayload,
  input: { tabId: string; projectId: string }
) {
  const db = persistenceDb();
  if (!db) return;
  // Only that project's row: a late "leave" must not drop the row a quick
  // move to another project just wrote for the same tab.
  const res = await db.query<{ org_id: string }>(
    `DELETE FROM user_presence
      WHERE user_id = $1 AND tab_id = $2 AND entity_type = $3 AND entity_id = $4
      RETURNING org_id`,
    [session.sub, input.tabId, PROJECT_PRESENCE_TYPE, input.projectId]
  );
  if (res.rows.length) await pushProjectPresence(session.org_id, input.projectId);
}

/** Keepalive: these browsers still have a live stream open. */
export async function touchPresenceBrowsers(
  pairs: { userId: string; browserId: string }[]
) {
  const db = persistenceDb();
  if (!db || !pairs.length) return;
  await db.query(
    `UPDATE user_presence p SET seen_at = now()
       FROM unnest($1::text[], $2::text[]) AS c(user_id, browser_id)
      WHERE p.user_id = c.user_id AND p.browser_id = c.browser_id
        AND p.entity_type = $3`,
    [pairs.map((p) => p.userId), pairs.map((p) => p.browserId), PROJECT_PRESENCE_TYPE]
  );
}

/** Drop project rows whose browser went quiet and tell those projects. */
export async function sweepProjectPresence() {
  const db = persistenceDb();
  if (!db) return 0;
  const res = await db.query<{ org_id: string; entity_id: string }>(
    `DELETE FROM user_presence
      WHERE entity_type = $1 AND seen_at < now() - ($2 || ' seconds')::interval
      RETURNING org_id, entity_id`,
    [PROJECT_PRESENCE_TYPE, String(PROJECT_PRESENCE_SWEEP_S)]
  );
  const seen = new Set<string>();
  for (const r of res.rows) {
    const key = `${r.org_id}\u0000${r.entity_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await pushProjectPresence(r.org_id, r.entity_id);
  }
  return res.rows.length;
}
