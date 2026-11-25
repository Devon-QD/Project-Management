import { randomUUID } from "node:crypto";

import { hashPassword } from "@/lib/auth/password";
import {
  DEFAULT_LOCAL_PASSWORD,
  isLocalAuthMode,
  listLocalUsers,
  saveLocalUser,
  unlockLocalUser,
  type LocalUser,
} from "@/lib/auth/local-users";
import { DEMO_ORG_ID, SYSTEM_ROLES } from "@/lib/permissions";
import { ROLE_PERMISSION_MATRIX } from "@/lib/permissions/matrix";

export { DEFAULT_LOCAL_PASSWORD };

const ROLE_IDS: Record<string, string> = {
  Admin: "00000000-0000-4000-8000-000000000011",
  "Project Manager": "00000000-0000-4000-8000-000000000012",
  "Procurement Officer": "00000000-0000-4000-8000-000000000013",
  "Site Staff": "00000000-0000-4000-8000-000000000014",
  Viewer: "00000000-0000-4000-8000-000000000015",
};

export type InviteInput = {
  email: string;
  full_name: string;
  role_name: string;
};

export function listUsers() {
  return listLocalUsers().map((u) => ({
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    role_name: u.role_name,
    role_id: u.role_id,
    status: u.status,
    mfa_required: u.mfa_required,
    failed_login_count: u.failed_login_count,
    locked_until: u.locked_until,
  }));
}

export function inviteUser(input: InviteInput): LocalUser | { error: string } {
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) return { error: "Invalid email" };
  if (listLocalUsers().some((u) => u.email === email)) {
    return { error: "User already exists" };
  }
  const role_name = SYSTEM_ROLES.includes(input.role_name as never)
    ? input.role_name
    : "Viewer";
  const user: LocalUser = {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    email,
    password_hash: hashPassword(DEFAULT_LOCAL_PASSWORD),
    full_name: input.full_name.trim() || email.split("@")[0] || "User",
    role_id: ROLE_IDS[role_name] ?? ROLE_IDS.Viewer!,
    role_name,
    // Local AUTH_MODE: create as active so login + permission checks work.
    // Non-local keeps invited until accept/activate.
    status: isLocalAuthMode() ? "active" : "invited",
    mfa_required: role_name === "Admin",
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  };
  saveLocalUser(user);
  return user;
}

export function bulkInvite(rows: InviteInput[]) {
  return rows.map((r) => ({ input: r, result: inviteUser(r) }));
}

export function updateUserRole(userId: string, role_name: string) {
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" };
  if (!SYSTEM_ROLES.includes(role_name as never)) return { error: "Invalid role" };
  user.role_name = role_name;
  user.role_id = ROLE_IDS[role_name] ?? user.role_id;
  user.mfa_required = role_name === "Admin";
  saveLocalUser(user);
  return { ok: true, user };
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

export function setUserPassword(userId: string, password: string) {
  if (!isLocalAuthMode()) {
    return {
      error: "Password changes require local auth (AUTH_MODE=local)." as const,
    };
  }
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user) return { error: "Not found" as const };
  user.password_hash = hashPassword(password);
  user.failed_login_count = 0;
  user.locked_until = null;
  if (user.status === "locked") user.status = "active";
  saveLocalUser(user);
  return { ok: true as const, user };
}

export function resetUserPasswordToDefault(userId: string) {
  return setUserPassword(userId, DEFAULT_LOCAL_PASSWORD);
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

export function unlockUserByEmail(email: string) {
  const user = unlockLocalUser(email);
  if (!user) return { error: "Not found" as const };
  return { ok: true as const, user };
}

export function listRolesWithPermissions() {
  return SYSTEM_ROLES.map((name) => ({
    id: ROLE_IDS[name],
    name,
    is_system: true,
    permissions: ROLE_PERMISSION_MATRIX[name],
  }));
}
