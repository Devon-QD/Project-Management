import { listLocalUsers } from "@/lib/auth/local-users";
import {
  ROLE_IDS,
  SYSTEM_ROLES,
  type PermissionScope,
  type SystemRoleName,
} from "@/lib/permissions";
import {
  ADMIN_PROTECTED_KEYS,
  DEFAULT_SCOPE_BY_SYSTEM_KEY,
  allPermissionKeys,
} from "@/lib/permissions/catalogue";
import {
  ROLE_PERMISSION_MATRIX,
  hydrateLivePermissionMatrix,
  type LiveMatrixEntry,
  type RolePermission,
} from "@/lib/permissions/matrix";
import { persistGlobal, persistentArray, touch } from "@/lib/persistence/state";

export type StoredRole = {
  id: string;
  name: string;
  description: string;
  system_key: string;
  is_system: boolean;
  default_scope: PermissionScope;
};

export type StoredRolePermission = {
  id: string;
  role_id: string;
  permission_key: string;
  scope: PermissionScope;
  max_amount_base: number | null;
};

export type LiveRole = StoredRole & {
  permissions: RolePermission[];
  user_count: number;
};

const SYSTEM_KEY_BY_ID: Record<string, SystemRoleName> = {
  [ROLE_IDS.Admin]: "Admin",
  [ROLE_IDS["Project Manager"]]: "Project Manager",
  [ROLE_IDS["Procurement Officer"]]: "Procurement Officer",
  [ROLE_IDS["Site Staff"]]: "Site Staff",
  [ROLE_IDS.Viewer]: "Viewer",
};

function defaultRoles(): StoredRole[] {
  return SYSTEM_ROLES.map((name) => ({
    id: ROLE_IDS[name],
    name,
    description: `${name} (system role)`,
    system_key: name,
    is_system: true,
    default_scope: DEFAULT_SCOPE_BY_SYSTEM_KEY[name] ?? "project",
  }));
}

function defaultPermissions(): StoredRolePermission[] {
  return SYSTEM_ROLES.flatMap((name) =>
    (ROLE_PERMISSION_MATRIX[name] ?? []).map((p) => ({
      id: `${ROLE_IDS[name]}:${p.key}`,
      role_id: ROLE_IDS[name],
      permission_key: p.key,
      scope: p.scope,
      max_amount_base: p.max_amount_base ?? null,
    }))
  );
}

const roles = persistentArray<StoredRole>("roles", defaultRoles);
const rolePermissions = persistentArray<StoredRolePermission>(
  "role_permissions",
  defaultPermissions
);

function normalizeRole(row: StoredRole): StoredRole {
  const system_key =
    row.system_key ||
    SYSTEM_KEY_BY_ID[row.id] ||
    (SYSTEM_ROLES.includes(row.name as SystemRoleName)
      ? row.name
      : row.name);
  return {
    id: row.id,
    name: row.name,
    description: row.description || `${row.name} (system role)`,
    system_key,
    is_system: row.is_system !== false,
    default_scope:
      row.default_scope ||
      DEFAULT_SCOPE_BY_SYSTEM_KEY[system_key] ||
      "project",
  };
}

function permissionsOf(roleId: string): RolePermission[] {
  return rolePermissions
    .filter((p) => p.role_id === roleId)
    .map((p) => ({
      key: p.permission_key,
      scope: p.scope,
      max_amount_base: p.max_amount_base,
    }));
}

function liveEntries(): LiveMatrixEntry[] {
  return roles.map((raw) => {
    const role = normalizeRole(raw);
    const permissions = permissionsOf(role.id);
    return {
      keys: [role.name, role.id, role.system_key].filter(Boolean),
      permissions,
    };
  });
}

function syncLiveMatrix() {
  hydrateLivePermissionMatrix(liveEntries());
}

function seedIfEmpty() {
  if (roles.length === 0) {
    roles.push(...defaultRoles());
    touch("roles");
  }
  if (rolePermissions.length === 0) {
    rolePermissions.push(...defaultPermissions());
    touch("role_permissions");
  }
  for (let i = 0; i < roles.length; i++) {
    const next = normalizeRole(roles[i]!);
    if (
      next.system_key !== roles[i]!.system_key ||
      next.default_scope !== roles[i]!.default_scope ||
      next.is_system !== roles[i]!.is_system
    ) {
      Object.assign(roles[i]!, next);
      touch("roles");
    }
  }
}

/** Add catalogue keys that a role never had. Never overwrite existing grants. */
function mergeMissingKeys() {
  let added = 0;
  const existing = new Set(
    rolePermissions.map((p) => `${p.role_id}:${p.permission_key}`)
  );
  for (const raw of roles) {
    const role = normalizeRole(raw);
    const system = role.system_key as SystemRoleName;
    const defaults = ROLE_PERMISSION_MATRIX[system] ?? [];
    for (const p of defaults) {
      const id = `${role.id}:${p.key}`;
      if (existing.has(id)) continue;
      rolePermissions.push({
        id,
        role_id: role.id,
        permission_key: p.key,
        scope: p.scope,
        max_amount_base: p.max_amount_base ?? null,
      });
      existing.add(id);
      added += 1;
    }
  }
  if (added) touch("role_permissions");
  return added;
}

let ensuring = false;

/** Seed, merge new feature keys, hydrate the live matrix. Safe to call often. */
export function ensureLiveRoles() {
  if (ensuring) return;
  ensuring = true;
  try {
    seedIfEmpty();
    mergeMissingKeys();
    syncLiveMatrix();
  } finally {
    ensuring = false;
  }
}

export function serializeLivePermissionMatrix(): LiveMatrixEntry[] {
  ensureLiveRoles();
  return liveEntries();
}

export function listLiveRoles(): LiveRole[] {
  ensureLiveRoles();
  const users = listLocalUsers();
  return roles.map((raw) => {
    const role = normalizeRole(raw);
    const user_count = users.filter(
      (u) =>
        u.role_id === role.id ||
        u.role_name === role.name ||
        (u.role_ids ?? []).includes(role.id) ||
        (u.role_names ?? []).includes(role.name)
    ).length;
    return {
      ...role,
      user_count,
      permissions: permissionsOf(role.id),
    };
  });
}

export function listRoleNames(): string[] {
  return listLiveRoles().map((r) => r.name);
}

export function findLiveRole(idOrName: string | null | undefined): LiveRole | null {
  if (!idOrName) return null;
  const needle = idOrName.trim();
  return (
    listLiveRoles().find(
      (r) => r.id === needle || r.name === needle || r.system_key === needle
    ) ?? null
  );
}

export function isAdminRole(
  roleName: string | null | undefined,
  roleId?: string | null
): boolean {
  if (roleId === ROLE_IDS.Admin) return true;
  const role = findLiveRole(roleId ?? roleName);
  return role?.system_key === "Admin" || roleName === "Admin";
}

export type UpdateRoleInput = {
  name?: string;
  description?: string;
  permissions?: RolePermission[];
};

export function updateLiveRole(
  roleId: string,
  input: UpdateRoleInput
): LiveRole | { error: string } {
  ensureLiveRoles();
  const idx = roles.findIndex((r) => r.id === roleId);
  if (idx < 0) return { error: "Role not found" };
  const current = normalizeRole(roles[idx]!);
  const nextName = (input.name ?? current.name).trim();
  if (!nextName) return { error: "Name is required" };
  if (nextName.length > 80) return { error: "Name is too long" };
  const clash = roles.find(
    (r) => r.id !== roleId && r.name.toLowerCase() === nextName.toLowerCase()
  );
  if (clash) return { error: "Another role already uses that name" };

  const nextPerms = input.permissions;
  if (nextPerms) {
    const keys = new Set(nextPerms.map((p) => p.key));
    if (current.system_key === "Admin") {
      const missing = ADMIN_PROTECTED_KEYS.filter((k) => !keys.has(k));
      if (missing.length) {
        return {
          error: `Admin must keep ${missing.join(", ")} so access cannot be locked out.`,
        };
      }
    }
    const allowed = new Set(allPermissionKeys());
    for (const p of nextPerms) {
      if (!allowed.has(p.key)) return { error: `Unknown permission ${p.key}` };
      if (p.scope !== "own" && p.scope !== "project" && p.scope !== "all") {
        return { error: `Invalid scope for ${p.key}` };
      }
    }
    for (let i = rolePermissions.length - 1; i >= 0; i--) {
      if (rolePermissions[i]!.role_id === roleId) rolePermissions.splice(i, 1);
    }
    for (const p of nextPerms) {
      rolePermissions.push({
        id: `${roleId}:${p.key}`,
        role_id: roleId,
        permission_key: p.key,
        scope: p.scope,
        max_amount_base: p.max_amount_base ?? null,
      });
    }
    touch("role_permissions");
  }

  const renamed = nextName !== current.name;
  Object.assign(roles[idx]!, {
    ...current,
    name: nextName,
    description: input.description?.trim() || current.description,
  });
  touch("roles");

  if (renamed) {
    for (const user of listLocalUsers()) {
      let touched = false;
      if (user.role_id === roleId || user.role_name === current.name) {
        user.role_name = nextName;
        user.role_id = roleId;
        touched = true;
      }
      const names = user.role_names?.length
        ? [...user.role_names]
        : user.role_name
          ? [user.role_name]
          : [];
      const ids = user.role_ids?.length
        ? [...user.role_ids]
        : user.role_id
          ? [user.role_id]
          : [];
      let multiTouched = false;
      for (let i = 0; i < names.length; i++) {
        if (names[i] === current.name || ids[i] === roleId) {
          names[i] = nextName;
          ids[i] = roleId;
          multiTouched = true;
        }
      }
      if (multiTouched) {
        user.role_names = names;
        user.role_ids = ids;
        touched = true;
      }
      if (touched) persistGlobal().kick?.();
    }
  }

  syncLiveMatrix();
  return findLiveRole(roleId)!;
}

export function resetLiveRole(roleId: string): LiveRole | { error: string } {
  ensureLiveRoles();
  const role = findLiveRole(roleId);
  if (!role) return { error: "Role not found" };
  const system = role.system_key as SystemRoleName;
  const defaults = ROLE_PERMISSION_MATRIX[system];
  if (!defaults) return { error: "No default matrix for this role" };
  return updateLiveRole(roleId, {
    name: system,
    description: `${system} (system role)`,
    permissions: defaults.map((p) => ({ ...p })),
  });
}
