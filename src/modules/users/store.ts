import { randomBytes, randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEFAULT_AUTH_POLICY } from "@/lib/auth/constants";
import { hashPassword, unusablePasswordHash } from "@/lib/auth/password";
import {
  DEFAULT_LOCAL_PASSWORD,
  deleteLocalUser,
  isLocalAuthMode,
  listLocalUsers,
  saveLocalUser,
  unlockLocalUser,
  type LocalUser,
} from "@/lib/auth/local-users";
import {
  deleteSessionsForUser,
  revokeSessionsForUser,
} from "@/lib/auth/user-sessions";
import { ENTITY_SPECS } from "@/lib/persistence/schema";
import { persistGlobal } from "@/lib/persistence/state";
import { DEMO_ORG_ID, ROLE_IDS } from "@/lib/permissions";
import {
  findLiveRole,
  isAdminRole,
  listLiveRoles,
  listRoleNames,
} from "@/modules/users/roles-store";
import { deletePrefsForUser } from "@/modules/notifications/rules";

export { DEFAULT_LOCAL_PASSWORD, ROLE_IDS };

export type InviteInput = {
  email: string;
  full_name: string;
  role_name: string;
  /** Optional extra roles (dual-role). Primary is role_name. */
  role_names?: string[];
};

export type CreateUserInput = InviteInput & {
  /**
   * Required for admin create-with-password. Invite omits it: the account
   * gets a password nobody knows until the person sets theirs from the
   * emailed link (never the shared default).
   */
  password?: string;
};

export function listUsers() {
  return listLocalUsers().map((u) => ({
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    role_name: u.role_name,
    role_id: u.role_id,
    role_names: u.role_names,
    role_ids: u.role_ids,
    status: u.status,
    mfa_required: u.mfa_required,
    failed_login_count: u.failed_login_count,
    locked_until: u.locked_until,
  }));
}

export function createUser(input: CreateUserInput): LocalUser | { error: string } {
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) return { error: "Invalid email" };
  if (listLocalUsers().some((u) => u.email === email)) {
    return { error: "User already exists" };
  }
  const minLen = DEFAULT_AUTH_POLICY.password_min_length;
  const password = input.password;
  if (password != null) {
    if (password.length < minLen) {
      return {
        error: `Password must be at least ${minLen} characters.`,
      };
    }
  }
  const requestedNames = [
    input.role_name,
    ...(input.role_names ?? []),
  ].filter(Boolean);
  const resolvedRoles = resolveRoleList(requestedNames);
  if (resolvedRoles.length === 0) {
    return { error: "Select at least one role" };
  }
  const primary =
    pickPrimaryFromResolved(resolvedRoles) ?? resolvedRoles[0]!;
  const role_name = primary.name;
  const user: LocalUser = {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    email,
    password_hash:
      password != null ? hashPassword(password) : unusablePasswordHash(),
    // Admin-chosen passwords are temporary in live databases. Invitees choose
    // their own on the link, so there is nothing to change afterwards.
    must_change_password:
      password != null ? forcePasswordChangeByDefault() : false,
    full_name: input.full_name.trim() || email.split("@")[0] || "User",
    role_id: primary.id,
    role_name,
    role_ids: resolvedRoles.map((r) => r.id),
    role_names: resolvedRoles.map((r) => r.name),
    // Local AUTH_MODE: create as active so login + permission checks work.
    // Non-local keeps invited until accept/activate.
    status: isLocalAuthMode() ? "active" : "invited",
    mfa_required: resolvedRoles.some((r) => isAdminRole(r.name, r.id)),
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
    weekly_capacity_hours: 40,
  };
  saveLocalUser(user);
  return user;
}

/**
 * Email invite: same as create, without a password. The caller issues a
 * single-use link (`issueAccountLink`) for the person to set their own.
 */
export function inviteUser(input: InviteInput): LocalUser | { error: string } {
  return createUser({ ...input, password: undefined });
}

export function bulkInvite(rows: InviteInput[]) {
  return rows.map((r) => ({ input: r, result: inviteUser(r) }));
}

function resolveRoleList(names: string[]) {
  const out: NonNullable<ReturnType<typeof findLiveRole>>[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const role = findLiveRole(raw);
    if (!role || seen.has(role.id)) continue;
    seen.add(role.id);
    out.push(role);
  }
  return out;
}

function pickPrimaryFromResolved(
  roles: NonNullable<ReturnType<typeof findLiveRole>>[]
) {
  return (
    roles.find((r) => isAdminRole(r.name, r.id)) ??
    roles.find((r) => r.system_key === "Procurement Officer") ??
    roles[0] ??
    null
  );
}

function userIsAdmin(user: LocalUser) {
  return (
    isAdminRole(user.role_name, user.role_id) ||
    (user.role_ids ?? []).some((id, i) =>
      isAdminRole(user.role_names?.[i] ?? null, id)
    ) ||
    (user.role_names ?? []).some((n) => isAdminRole(n))
  );
}

/** Assign one or more org roles (OR semantics for permissions). */
export function updateUserRoles(userId: string, role_names: string[]) {
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" };
  const resolved = resolveRoleList(role_names);
  if (resolved.length === 0) return { error: "Select at least one role" };
  const wasAdmin = userIsAdmin(user);
  const willBeAdmin = resolved.some((r) => isAdminRole(r.name, r.id));
  if (wasAdmin && !willBeAdmin) {
    const remainingAdmins = listLocalUsers().filter(
      (u) => u.id !== userId && userIsAdmin(u)
    );
    if (remainingAdmins.length === 0) {
      return { error: "Cannot remove the last admin role." };
    }
  }
  const primary = pickPrimaryFromResolved(resolved)!;
  user.role_id = primary.id;
  user.role_name = primary.name;
  user.role_ids = resolved.map((r) => r.id);
  user.role_names = resolved.map((r) => r.name);
  user.mfa_required = willBeAdmin;
  saveLocalUser(user);
  return { ok: true, user };
}

/** @deprecated Prefer updateUserRoles for dual-role support. */
export function updateUserRole(userId: string, role_name: string) {
  return updateUserRoles(userId, [role_name]);
}

export function updateUserFullName(userId: string, full_name: string) {
  const name = full_name.trim();
  if (!name) return { error: "Name is required" as const };
  if (name.length > 120) return { error: "Name is too long" as const };
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" as const };
  user.full_name = name;
  saveLocalUser(user);
  return { ok: true as const, user };
}

export function setUserPassword(
  userId: string,
  password: string,
  opts: { mustChange?: boolean } = {}
) {
  if (!isLocalAuthMode()) {
    return {
      error: "Password changes require local auth (AUTH_MODE=local)." as const,
    };
  }
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" as const };
  user.password_hash = hashPassword(password);
  user.must_change_password = opts.mustChange ?? forcePasswordChangeByDefault();
  user.failed_login_count = 0;
  user.locked_until = null;
  if (user.status === "locked") user.status = "active";
  saveLocalUser(user);
  return { ok: true as const, user };
}

/**
 * Live office databases (PM_TU_REQUIRE_PG=1) force a change after any
 * admin-set password. Dev / test benches keep seed logins usable.
 */
function forcePasswordChangeByDefault() {
  return process.env.PM_TU_REQUIRE_PG === "1";
}

/** Readable one-time password (no 0/O/1/l) the admin passes on once. */
export function generateTemporaryPassword(length = 14) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[bytes[i]! % alphabet.length];
  return out;
}

/**
 * Admin reset: a fresh random password per reset (never the shared default),
 * and the user must replace it at next login.
 */
export function resetUserPasswordToTemporary(userId: string) {
  const temporaryPassword = generateTemporaryPassword();
  const result = setUserPassword(userId, temporaryPassword, { mustChange: true });
  if ("error" in result && result.error) return { error: result.error };
  if (!("user" in result) || !result.user) return { error: "Not found" as const };
  return { ok: true as const, user: result.user, temporaryPassword };
}

/** Tests / seeds only. */
export function resetUserPasswordToDefault(userId: string) {
  return setUserPassword(userId, DEFAULT_LOCAL_PASSWORD, { mustChange: true });
}

export function setUserStatus(
  userId: string,
  status: LocalUser["status"]
) {
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" };
  user.status = status;
  if (status === "active") {
    user.locked_until = null;
    user.failed_login_count = 0;
  }
  saveLocalUser(user);
  return { ok: true, user };
}

export function setUserTotpSecret(userId: string, secret: string | null) {
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" as const };
  user.mfa_secret = secret;
  user.mfa_required = secret != null ? true : userIsAdmin(user);
  saveLocalUser(user);
  return { ok: true as const, enrolled: secret != null, user };
}

export function unlockUserByEmail(email: string) {
  const user = unlockLocalUser(email);
  if (!user) return { error: "Not found" as const };
  return { ok: true as const, user };
}

export type DeleteUserResult =
  | { ok: true; mode: "deleted" | "deactivated"; user: LocalUser }
  | { error: string };

/** True when in-memory rows would violate a users FK that is not CASCADE/SET NULL. */
export function userHasBlockingFkRefs(userId: string): boolean {
  for (const spec of ENTITY_SPECS) {
    for (const fk of spec.fks ?? []) {
      if (fk.ref !== "users") continue;
      if (fk.onDelete === "cascade" || fk.onDelete === "set null") continue;
      const container = persistGlobal().containers.get(spec.key);
      if (!container) continue;
      const rows =
        container.kind === "map"
          ? Array.from(container.value.values())
          : container.kind === "array"
            ? container.value
            : [container.value];
      if (rows.some((r) => String(r[fk.column] ?? "") === userId)) return true;
    }
  }
  return false;
}

export function assertUserDeletable(
  userId: string,
  actorId: string
): LocalUser | { error: string } {
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" };
  if (user.id === actorId) {
    return { error: "You cannot delete the signed-in account." };
  }
  const remainingAdmins = listLocalUsers().filter(
    (u) => u.id !== userId && userIsAdmin(u)
  );
  if (userIsAdmin(user) && remainingAdmins.length === 0) {
    return { error: "Cannot delete the last admin." };
  }
  return user;
}

/**
 * Hard-delete when FKs allow it. Soft-deactivate when other rows still
 * reference the person. Never removes the last admin or the signed-in account.
 */
export function deleteUser(
  userId: string,
  actorId: string,
  opts?: { blockingRefs?: boolean; actorName?: string }
): DeleteUserResult {
  const gate = assertUserDeletable(userId, actorId);
  if ("error" in gate) return gate;
  const snapshot: LocalUser = { ...gate };
  const blocking = opts?.blockingRefs ?? userHasBlockingFkRefs(userId);
  const by = opts?.actorName ?? "Admin";

  if (blocking) {
    revokeSessionsForUser(userId, by, "deactivated");
    const result = setUserStatus(userId, "deactivated");
    if ("error" in result) {
      return { error: result.error ?? "Not found" };
    }
    return { ok: true, mode: "deactivated", user: result.user };
  }

  deletePrefsForUser(userId);
  deleteSessionsForUser(userId);
  deleteLocalUser(userId);
  dismissLinkedNotices({ userId, entityType: "user", entityId: userId });
  return { ok: true, mode: "deleted", user: snapshot };
}

export function listRolesWithPermissions() {
  return listLiveRoles().map((role) => ({
    id: role.id,
    name: role.name,
    system_key: role.system_key,
    is_system: role.is_system,
    default_scope: role.default_scope,
    user_count: role.user_count,
    permissions: role.permissions,
  }));
}

export { listRoleNames };
