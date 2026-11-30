import "server-only";

import type { SessionPayload } from "@/lib/auth/session";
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
