import { ROLE_IDS, SYSTEM_ROLES, type SystemRoleName } from "@/lib/permissions";
import { roleHasPermission } from "@/lib/permissions/matrix";
import type { PermissionScopeNeeded } from "@/lib/permissions/scope";
import type { SessionPayload } from "@/lib/auth/session";

/** Anything that can carry one or many org roles (session, local user, UI). */
export type RoleBearer = {
  role_id?: string | null;
  role_name?: string | null;
  role_ids?: string[] | null;
  role_names?: string[] | null;
};

export type RoleRef = { id: string; name: string; system_key?: string };

/**
 * Prefer Admin when present, else first system role in SPEC order, else first.
 * Keeps `role_id` / `role_name` stable for display and legacy single-role callers.
 */
export function pickPrimaryRole(roles: RoleRef[]): RoleRef | null {
  if (roles.length === 0) return null;
  const admin = roles.find(
    (r) => r.id === ROLE_IDS.Admin || r.system_key === "Admin" || r.name === "Admin"
  );
  if (admin) return admin;
  for (const name of SYSTEM_ROLES) {
    const hit = roles.find(
      (r) => r.system_key === name || r.name === name || r.id === ROLE_IDS[name]
    );
    if (hit) return hit;
  }
  return roles[0] ?? null;
}

/** Unique role ids from arrays + legacy primary fields. */
export function collectRoleIds(bearer: RoleBearer): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | null | undefined) => {
    const v = id?.trim();
    if (!v || seen.has(v)) return;
    seen.add(v);
    out.push(v);
  };
  for (const id of bearer.role_ids ?? []) push(id);
  push(bearer.role_id);
  return out;
}

/** Unique role names from arrays + legacy primary fields. */
export function collectRoleNames(bearer: RoleBearer): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (name: string | null | undefined) => {
    const v = name?.trim();
    if (!v || seen.has(v)) return;
    seen.add(v);
    out.push(v);
  };
  for (const name of bearer.role_names ?? []) push(name);
  push(bearer.role_name);
  return out;
}

export function formatRoleNames(names: string[]): string {
  return names.filter(Boolean).join(" · ");
}

export function rolesHavePermission(
  roles: string[],
  key: string,
  opts?: { amount?: number; scopeNeeded?: PermissionScopeNeeded }
): boolean {
  if (roles.length === 0) return false;
  return roles.some((role) => roleHasPermission(role, key, opts));
}

export function sessionRoleNames(session: RoleBearer): string[] {
  return collectRoleNames(session);
}

export function sessionRoleIds(session: RoleBearer): string[] {
  return collectRoleIds(session);
}

export function sessionHasRoleId(session: RoleBearer, roleId: string): boolean {
  return collectRoleIds(session).includes(roleId);
}

export function sessionHasRoleName(
  session: RoleBearer,
  roleName: string
): boolean {
  const needle = roleName.trim().toLowerCase();
  return collectRoleNames(session).some((n) => n.toLowerCase() === needle);
}

/**
 * System-role detection prefers stable ROLE_IDS so a custom role renamed
 * "Admin" / "Procurement Officer" does not inherit those powers.
 */
export function sessionHasSystemRole(
  session: RoleBearer,
  systemKey: SystemRoleName
): boolean {
  const want = ROLE_IDS[systemKey];
  if (sessionHasRoleId(session, want)) return true;
  const ids = collectRoleIds(session);
  // Legacy name-only cookies / empty role_id.
  if (ids.length === 0) return sessionHasRoleName(session, systemKey);
  return false;
}

export function sessionIsAdmin(session: RoleBearer): boolean {
  if (sessionHasRoleId(session, ROLE_IDS.Admin)) return true;
  // Legacy: empty role_id falls back to display name (project-acl contract).
  if (!session.role_id) {
    return (
      session.role_name === "Admin" ||
      (session.role_names ?? []).includes("Admin")
    );
  }
  return false;
}

/**
 * Only Admin or Procurement Officer may change procurement phase/step state.
 * Dual-role users qualify when Procurement Officer is among their roles.
 */
export function canManageProcurementPhase(session: RoleBearer): boolean {
  if (sessionIsAdmin(session)) return true;
  return sessionHasSystemRole(session, "Procurement Officer");
}
