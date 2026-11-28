export type SessionLookup = { user_agent: string | null; ip: string | null };

export type AuditSessionFields = {
  session_id: string | null;
  ip: string | null;
  user_agent: string | null;
};

export type AuditSessionDisplay = {
  session_id: string | null;
  session_user_agent: string | null;
  session_ip: string | null;
};

/**
 * Display fields for a stored `session_id`. Rows with no session_id stay empty —
 * never invent a session from nearby `user_sessions` rows.
 */
export function attachSessionDisplay(
  row: AuditSessionFields,
  sessions: Map<string, SessionLookup>
): AuditSessionDisplay {
  const sid = row.session_id ?? null;
  if (!sid) {
    return { session_id: null, session_user_agent: null, session_ip: null };
  }
  const sess = sessions.get(sid);
  return {
    session_id: sid,
    session_user_agent: sess?.user_agent ?? row.user_agent ?? null,
    session_ip: sess?.ip ?? row.ip ?? null,
  };
}
