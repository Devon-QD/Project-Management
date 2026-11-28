import type { SessionPayload } from "@/lib/auth/session";
import { persistentMap, touch } from "@/lib/persistence/state";

/**
 * Server-side record of every signed session cookie (`sid`). The cookie stays
 * the credential; this row is what makes a session listable and revocable.
 * Cookies issued before this table existed are backfilled on first use.
 */
export type UserSession = {
  sid: string;
  org_id: string;
  user_id: string;
  email: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  remember: boolean;
  mfa_ok: boolean;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
};

/** last_seen_at is only rewritten when older than this, to keep writes cheap. */
const TOUCH_INTERVAL_MS = 60_000;

const sessions = persistentMap<UserSession>("user_sessions", () => new Map(), (r) => r.sid);

export function recordSessionStart(
  payload: SessionPayload,
  meta: { ip: string | null; user_agent: string | null; remember: boolean }
) {
  const now = new Date().toISOString();
  const row: UserSession = {
    sid: payload.sid,
    org_id: payload.org_id,
    user_id: payload.sub,
    email: payload.email,
    created_at: new Date(payload.iat * 1000).toISOString(),
    last_seen_at: now,
    expires_at: new Date(payload.exp * 1000).toISOString(),
    ip: meta.ip,
    user_agent: meta.user_agent,
    remember: meta.remember,
    mfa_ok: payload.mfa_ok,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
  };
  sessions.set(row.sid, row);
  touch("user_sessions");
  return row;
}

/**
 * Returns false when the cookie's session was revoked. Unknown sids (cookies
 * signed before this table existed) are backfilled and allowed.
 */
export function touchSession(
  payload: SessionPayload,
  meta: { ip: string | null; user_agent: string | null }
): boolean {
  if (!payload.sid) return true;
  const row = sessions.get(payload.sid);
  if (!row) {
    recordSessionStart(payload, { ...meta, remember: payload.exp - payload.iat > 24 * 3600 });
    return true;
  }
  if (row.revoked_at) return false;
  const changedMfa = payload.mfa_ok && !row.mfa_ok;
  const expiresAt = new Date(payload.exp * 1000).toISOString();
  if (
    changedMfa ||
    expiresAt !== row.expires_at ||
    Date.now() - Date.parse(row.last_seen_at) > TOUCH_INTERVAL_MS
  ) {
    sessions.set(row.sid, {
      ...row,
      last_seen_at: new Date().toISOString(),
      expires_at: expiresAt,
      mfa_ok: row.mfa_ok || payload.mfa_ok,
      ip: meta.ip ?? row.ip,
      user_agent: meta.user_agent ?? row.user_agent,
    });
    touch("user_sessions");
  }
  return true;
}

export function getUserSession(sid: string) {
  return sessions.get(sid) ?? null;
}

export function listUserSessions(filter: { orgId: string; userId?: string; includeEnded?: boolean }) {
  const now = Date.now();
  return Array.from(sessions.values())
    .filter(
      (s) =>
        s.org_id === filter.orgId &&
        (!filter.userId || s.user_id === filter.userId) &&
        (filter.includeEnded || (!s.revoked_at && Date.parse(s.expires_at) > now))
    )
    .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at));
}

export function revokeUserSession(sid: string, by: string, reason: string) {
  const row = sessions.get(sid);
  if (!row || row.revoked_at) return row ?? null;
  const next = { ...row, revoked_at: new Date().toISOString(), revoked_by: by, revoke_reason: reason };
  sessions.set(sid, next);
  touch("user_sessions");
  return next;
}

export function revokeSessionsForUser(userId: string, by: string, reason: string) {
  let n = 0;
  for (const row of sessions.values()) {
    if (row.user_id === userId && !row.revoked_at) {
      revokeUserSession(row.sid, by, reason);
      n += 1;
    }
  }
  return n;
}

/** Drop session rows so a user DELETE can cascade without re-upserting them. */
export function deleteSessionsForUser(userId: string) {
  let n = 0;
  for (const [sid, row] of sessions) {
    if (row.user_id === userId) {
      sessions.delete(sid);
      n += 1;
    }
  }
  if (n) touch("user_sessions");
  return n;
}
