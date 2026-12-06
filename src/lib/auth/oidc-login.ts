import { logAudit, logAuthEvent } from "@/lib/audit/log";
import { LOGIN_SQL_KEYS, type LocalLoginResult } from "@/lib/auth/local-login";
import { getLocalUser, saveLocalUser, type LocalUser } from "@/lib/auth/local-users";
import { loginRequiresMfa } from "@/lib/auth/mfa-policy";
import type { OidcIdentity, OidcProviderId } from "@/lib/auth/oidc";
import { portalHomeForEmail } from "@/lib/auth/portal-home";
import { safeNextPath } from "@/lib/auth/request-url";
import { newSessionId, type SessionPayload } from "@/lib/auth/session";
import { recordSessionStart } from "@/lib/auth/user-sessions";
import { trackRequestForPersistence } from "@/lib/persistence/request";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { createUser, updateUserRoles } from "@/modules/users/store";
import { findLiveRole } from "@/modules/users/roles-store";

/**
 * Who may sign in with Microsoft or Google, and with which roles (1.43).
 * All from the install's environment:
 *
 * - `OIDC_ALLOWED_DOMAINS`: email domains that may sign in this way
 *   ("contoso.com, contoso.co.tt"). Empty = any, for Microsoft (one tenant
 *   already); Google needs it before it creates accounts.
 * - `OIDC_AUTO_CREATE=1`: a person with no account gets one on first sign-in
 *   (no password), with roles from their groups or `OIDC_DEFAULT_ROLE`.
 *   Off: an administrator adds people first (Admin → Users), by email.
 * - `OIDC_GROUP_ROLES`: Entra group object ids to roles,
 *   "<group id>=Project Manager; <group id>=Admin". On each sign-in a person
 *   in mapped groups gets exactly those roles.
 * - `OIDC_REQUIRE_GROUP=1`: nobody signs in this way unless they are in a
 *   mapped group, so access is granted and taken away in Entra.
 * - `OIDC_PASSWORD_LOGIN=admins`: see `sso-policy.ts`.
 *
 * Multi-factor: an administrator who must use 2FA here still enters their
 * code unless the provider says it did multi-factor sign-in (`amr` "mfa",
 * which Entra sends when Conditional Access asked for it).
 */

type Env = Record<string, string | undefined>;

export function allowedDomains(env: Env = process.env): string[] {
  return (env.OIDC_ALLOWED_DOMAINS ?? "")
    .split(/[,;\s]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

/** `OIDC_GROUP_ROLES` as group id → role names. */
export function groupRoleMap(env: Env = process.env): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of (env.OIDC_GROUP_ROLES ?? "").split(/[;\n]+/)) {
    const m = /^\s*([^=:]+?)\s*[=:]\s*(.+?)\s*$/.exec(part);
    if (!m) continue;
    const group = m[1]!.toLowerCase();
    const list = out.get(group) ?? [];
    if (!list.includes(m[2]!)) list.push(m[2]!);
    out.set(group, list);
  }
  return out;
}

/** Role names the person's groups map to (known roles only), in a stable order. */
export function rolesForGroups(groups: readonly string[], env: Env = process.env): string[] {
  const map = groupRoleMap(env);
  const names = new Set<string>();
  for (const g of groups) for (const name of map.get(g.toLowerCase()) ?? []) names.add(name);
  return [...names].filter((n) => findLiveRole(n)).sort((a, b) => a.localeCompare(b));
}

const LABEL: Record<OidcProviderId, string> = { microsoft: "Microsoft", google: "Google" };

/**
 * Match a person the provider signed in to an account and build their
 * session. Callers set the cookie, as for a password sign-in.
 */
export async function authenticateOidcLogin(opts: {
  identity: OidcIdentity;
  remember: boolean;
  ip: string | null;
  ua: string | null;
  next?: unknown;
  env?: Env;
}): Promise<LocalLoginResult> {
  const env = opts.env ?? process.env;
  const { identity, ip, ua } = opts;
  const email = identity.email.toLowerCase();
  const fail = async (reason: string, error: string, user?: LocalUser | null): Promise<LocalLoginResult> => {
    await logAuthEvent({
      org_id: user?.org_id ?? null,
      event_type: "login_failed",
      user_id: user?.id ?? null,
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: `${identity.provider}_${reason}`,
    });
    return { ok: false, error };
  };

  const domains = allowedDomains(env);
  const domain = email.split("@")[1] ?? "";
  if (domains.length && !domains.includes(domain)) {
    return fail("domain", `${email} can't sign in here. Use your work account.`);
  }

  const mapped = rolesForGroups(identity.groups, env);
  if (env.OIDC_REQUIRE_GROUP === "1" && !mapped.length) {
    return fail("no_group", "Your account is not in a group that can use this app. Ask your IT administrator.");
  }

  await reloadSqlCollections(LOGIN_SQL_KEYS, { force: true });
  let user = getLocalUser(email);
  let created = false;
  if (!user) {
    const mayCreate =
      env.OIDC_AUTO_CREATE === "1" && (identity.provider === "microsoft" || domains.length > 0);
    const defaultRole = env.OIDC_DEFAULT_ROLE?.trim();
    const roles = mapped.length ? mapped : defaultRole && findLiveRole(defaultRole) ? [defaultRole] : [];
    if (!mayCreate || !roles.length) {
      return fail("unknown_user", `There is no account for ${email} here yet. Ask an administrator to add you.`);
    }
    const res = createUser({
      email,
      full_name: identity.name,
      role_name: roles[0]!,
      role_names: roles,
      password: undefined,
    });
    if ("error" in res) return fail("create_failed", "Your account could not be set up. Ask an administrator.");
    user = res;
    created = true;
  }

  if (user.status === "deactivated") {
    return fail("deactivated", "This account is deactivated.", user);
  }
  // The provider proved the address: an invitation is accepted.
  if (user.status === "invited") user.status = "active";

  // Groups decide roles when they are mapped.
  const before = user.role_names?.length ? [...user.role_names] : [user.role_name];
  const sorted = (names: string[]) => [...names].sort((a, b) => a.localeCompare(b)).join("|");
  if (mapped.length && !created && sorted(before) !== sorted(mapped)) {
    const res = updateUserRoles(user.id, mapped);
    if (res && !("error" in res)) {
      user = getLocalUser(email) ?? user;
      await logAudit({
        session: null,
        org_id: user.org_id,
        action: "update",
        entity_type: "user",
        entity_id: user.id,
        entity_label: user.email,
        before_data: { roles: before },
        after_data: { roles: mapped, reason: `${LABEL[identity.provider]} groups` },
        changed_fields: ["role_names"],
      });
    }
  }
  if (created) {
    await logAudit({
      session: null,
      org_id: user.org_id,
      action: "create",
      entity_type: "user",
      entity_id: user.id,
      entity_label: user.email,
      after_data: { roles: user.role_names, reason: `First sign-in with ${LABEL[identity.provider]}` },
    });
  }
  saveLocalUser(user);

  const mfaRequired = loginRequiresMfa(user) && !identity.mfa;
  const now = Math.floor(Date.now() / 1000);
  const ttlHours = opts.remember ? 24 * 30 : 12;
  const payload: SessionPayload = {
    sub: user.id,
    email: user.email,
    full_name: user.full_name,
    org_id: user.org_id,
    role_id: user.role_id,
    role_name: user.role_name,
    role_ids: user.role_ids?.length ? [...user.role_ids] : [user.role_id],
    role_names: user.role_names?.length ? [...user.role_names] : [user.role_name],
    status: user.status,
    mfa_required: mfaRequired,
    mfa_ok: !mfaRequired,
    // No password to change: they signed in with their work account.
    pwd_change: false,
    sid: newSessionId(),
    iat: now,
    exp: now + ttlHours * 3600,
  };
  recordSessionStart(payload, { ip, user_agent: ua, remember: opts.remember });
  await trackRequestForPersistence(payload);
  await flushPersistence(null);
  await logAuthEvent({
    org_id: user.org_id,
    event_type: mfaRequired ? "login_mfa_pending" : "login_success",
    user_id: user.id,
    email_attempted: email,
    ip,
    user_agent: ua,
    session_id: payload.sid,
    failure_reason: null,
  });
  const next = mfaRequired ? "/login/mfa" : (portalHomeForEmail(user.email) ?? safeNextPath(opts.next));
  return { ok: true, payload, mfaRequired, next };
}
