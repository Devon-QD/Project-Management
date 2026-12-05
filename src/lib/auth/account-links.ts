/**
 * Single-use account links (1.26.0): an invite, a password reset, or the
 * first Admin's setup on a new customer install.
 *
 * - The token is 32 random bytes; only its SHA-256 is stored.
 * - A link works once and expires 72 hours after it was issued.
 * - Issuing a new link for someone replaces any unused one they had.
 * - Opening the link lets the person choose their own password; nobody
 *   else ever knows it (no shared default password).
 */

import { randomUUID } from "node:crypto";

import { DEFAULT_AUTH_POLICY } from "@/lib/auth/constants";
import {
  DEFAULT_LOCAL_PASSWORD,
  listLocalUsers,
  saveLocalUser,
  type LocalUser,
} from "@/lib/auth/local-users";
import {
  hashLinkToken,
  hashPasswordAsync,
  newLinkToken,
} from "@/lib/auth/password";
import { publicAppUrl } from "@/lib/install/config";
import { persistentArray, touch } from "@/lib/persistence/state";

export type AccountLinkPurpose = "invite" | "reset" | "setup";

export type AccountLinkToken = {
  id: string;
  org_id: string;
  user_id: string;
  purpose: AccountLinkPurpose;
  token_hash: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  created_by: string | null;
};

export const ACCOUNT_LINK_TTL_HOURS = 72;
export const ACCOUNT_LINK_TTL_MS = ACCOUNT_LINK_TTL_HOURS * 60 * 60 * 1000;
/** Public page that takes `?token=`; listed in the middleware's public paths. */
export const ACCOUNT_LINK_PATH = "/set-password";

/** Used / expired rows are kept this long for support questions, then pruned. */
const KEEP_SPENT_MS = 30 * 24 * 60 * 60 * 1000;

const links = persistentArray<AccountLinkToken>("account_link_tokens", () => []);

function iso(ms: number) {
  return new Date(ms).toISOString();
}

function pruneSpent(now: number) {
  let removed = 0;
  for (let i = links.length - 1; i >= 0; i--) {
    const row = links[i]!;
    const spentAt = row.used_at
      ? Date.parse(row.used_at)
      : Date.parse(row.expires_at);
    if (Number.isFinite(spentAt) && spentAt + KEEP_SPENT_MS < now) {
      links.splice(i, 1);
      removed += 1;
    }
  }
  return removed;
}

/** Full link for a token, on this install's public address. */
export function accountLinkUrl(token: string) {
  return `${publicAppUrl()}${ACCOUNT_LINK_PATH}?token=${encodeURIComponent(token)}`;
}

/**
 * Issue a fresh link for `user`. Any unused link they had stops working.
 * Returns the raw token once; it is not stored anywhere.
 */
export function issueAccountLink(input: {
  user: Pick<LocalUser, "id" | "org_id">;
  purpose: AccountLinkPurpose;
  createdBy?: string | null;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  for (let i = links.length - 1; i >= 0; i--) {
    const row = links[i]!;
    if (row.user_id === input.user.id && !row.used_at) links.splice(i, 1);
  }
  pruneSpent(now);
  const token = newLinkToken();
  const link: AccountLinkToken = {
    id: randomUUID(),
    org_id: input.user.org_id,
    user_id: input.user.id,
    purpose: input.purpose,
    token_hash: hashLinkToken(token),
    created_at: iso(now),
    expires_at: iso(now + ACCOUNT_LINK_TTL_MS),
    used_at: null,
    created_by: input.createdBy ?? null,
  };
  links.push(link);
  touch("account_link_tokens");
  return { token, link, url: accountLinkUrl(token) };
}

export type AccountLinkFailure = "invalid" | "used" | "expired";

export type AccountLinkCheck =
  | { ok: true; link: AccountLinkToken; user: LocalUser }
  | { ok: false; reason: AccountLinkFailure };

/** Is this token a live link? Does not use it up. */
export function checkAccountLink(
  token: string | null | undefined,
  now = Date.now()
): AccountLinkCheck {
  const raw = (token ?? "").trim();
  if (!raw || raw.length > 256) return { ok: false, reason: "invalid" };
  const hash = hashLinkToken(raw);
  const link = links.find((l) => l.token_hash === hash);
  if (!link) return { ok: false, reason: "invalid" };
  if (link.used_at) return { ok: false, reason: "used" };
  if (Date.parse(link.expires_at) <= now) return { ok: false, reason: "expired" };
  const user = listLocalUsers().find((u) => u.id === link.user_id);
  if (!user || user.status === "deactivated") return { ok: false, reason: "invalid" };
  return { ok: true, link, user };
}

export function accountLinkFailureMessage(reason: AccountLinkFailure) {
  switch (reason) {
    case "used":
      return "This link has already been used. Sign in with the password you chose, or ask your administrator for a new link.";
    case "expired":
      return `This link has expired (links last ${ACCOUNT_LINK_TTL_HOURS} hours). Ask your administrator for a new one.`;
    default:
      return "This link is not valid. Check you copied all of it, or ask your administrator for a new one.";
  }
}

/** Password rules for a link; null when acceptable. */
export function accountLinkPasswordError(password: string, confirm: string) {
  const minLen = DEFAULT_AUTH_POLICY.password_min_length;
  if (password.length < minLen) {
    return `Password must be at least ${minLen} characters.`;
  }
  if (password.length > 256) return "Password is too long.";
  if (password === DEFAULT_LOCAL_PASSWORD) {
    return "Choose a password of your own, not the old shared default.";
  }
  if (password !== confirm) {
    return "Password and confirmation do not match.";
  }
  return null;
}

export type AcceptAccountLinkResult =
  | { ok: true; user: LocalUser; purpose: AccountLinkPurpose }
  | { ok: false; error: string; reason?: AccountLinkFailure };

/**
 * Use the link: set the person's own password and mark the link used, so it
 * never works again. The caller flushes persistence (and, on Postgres,
 * claims the row first so two workers cannot both accept it).
 */
export async function acceptAccountLink(input: {
  token: string;
  password: string;
  confirmPassword: string;
  now?: number;
}): Promise<AcceptAccountLinkResult> {
  const now = input.now ?? Date.now();
  const check = checkAccountLink(input.token, now);
  if (!check.ok) {
    return {
      ok: false,
      reason: check.reason,
      error: accountLinkFailureMessage(check.reason),
    };
  }
  const pwError = accountLinkPasswordError(input.password, input.confirmPassword);
  if (pwError) return { ok: false, error: pwError };

  // Mark used before the slow hash so a second submit in this worker fails.
  check.link.used_at = iso(now);
  touch("account_link_tokens");

  const user = check.user;
  user.password_hash = await hashPasswordAsync(input.password);
  user.must_change_password = false;
  user.failed_login_count = 0;
  user.locked_until = null;
  if (user.status === "invited" || user.status === "locked") user.status = "active";
  saveLocalUser(user);
  return { ok: true, user, purpose: check.link.purpose };
}

/** Unused, unexpired link per user id (admin list: "invite pending"). */
export function openAccountLinksByUser(now = Date.now()) {
  const out = new Map<string, { purpose: AccountLinkPurpose; expires_at: string }>();
  for (const l of links) {
    if (l.used_at || Date.parse(l.expires_at) <= now) continue;
    out.set(l.user_id, { purpose: l.purpose, expires_at: l.expires_at });
  }
  return out;
}

/** Tests only. */
export function _accountLinksForTests() {
  return links;
}
