"use server";

import { headers } from "next/headers";

import { logAuthEvent } from "@/lib/audit/log";
import {
  acceptAccountLink,
  accountLinkFailureMessage,
  accountLinkPasswordError,
  checkAccountLink,
} from "@/lib/auth/account-links";
import { revokeSessionsForUser } from "@/lib/auth/user-sessions";
import {
  flushPersistence,
  persistenceDb,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { extractClientIp, extractUserAgent } from "@/lib/request-context";

const LINK_SQL_KEYS = new Set(["users", "account_link_tokens"]);

/**
 * Claim the link row in Postgres so two workers cannot both accept it.
 * true = this request owns it. A row not flushed yet (issued in this worker a
 * moment ago) is left to the in-memory check.
 */
async function claimLinkInSql(id: string, usedAt: string): Promise<boolean> {
  const db = persistenceDb();
  if (!db) return true;
  const claimed = await db.query<{ id: string }>(
    "UPDATE account_link_tokens SET used_at = $2 WHERE id = $1 AND used_at IS NULL RETURNING id",
    [id, usedAt]
  );
  if (claimed.rows.length === 1) return true;
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM account_link_tokens WHERE id = $1",
    [id]
  );
  return existing.rows.length === 0;
}

export type AcceptAccountLinkActionResult =
  | { ok: true; email: string; purpose: "invite" | "reset" | "setup" }
  | { ok: false; error: string; spent?: boolean };

/** /set-password: choose your own password from a single-use link. */
export async function acceptAccountLinkAction(input: {
  token: string;
  password: string;
  confirmPassword: string;
}): Promise<AcceptAccountLinkActionResult> {
  const token = String(input.token ?? "");
  const password = String(input.password ?? "");
  const confirmPassword = String(input.confirmPassword ?? "");

  await reloadSqlCollections(LINK_SQL_KEYS, { force: true });

  const check = checkAccountLink(token);
  if (!check.ok) {
    return {
      ok: false,
      spent: true,
      error: accountLinkFailureMessage(check.reason),
    };
  }
  // Password rules first: a typo must not burn the link.
  const pwError = accountLinkPasswordError(password, confirmPassword);
  if (pwError) return { ok: false, error: pwError };

  const now = Date.now();
  if (!(await claimLinkInSql(check.link.id, new Date(now).toISOString()))) {
    return {
      ok: false,
      spent: true,
      error: accountLinkFailureMessage("used"),
    };
  }

  const result = await acceptAccountLink({
    token,
    password,
    confirmPassword,
    now,
  });
  if (!result.ok) {
    return { ok: false, error: result.error, spent: Boolean(result.reason) };
  }

  // A reset means the old password may be known to someone else: sign the
  // account out everywhere. Invite / setup accounts have no sessions yet.
  if (result.purpose === "reset") {
    revokeSessionsForUser(result.user.id, result.user.full_name, "password_reset");
  }
  await flushPersistence(null);

  const h = await headers();
  await logAuthEvent({
    org_id: result.user.org_id,
    event_type: "password_change",
    user_id: result.user.id,
    email_attempted: result.user.email,
    ip: extractClientIp(h),
    user_agent: extractUserAgent(h),
    failure_reason: null,
  });

  return { ok: true, email: result.user.email, purpose: result.purpose };
}
