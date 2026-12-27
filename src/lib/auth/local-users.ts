import {
  hashPassword,
  needsRehash,
  verifyPassword,
  verifyPasswordSync,
} from "@/lib/auth/password";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { allowDemoSeed, persistentMap, touch } from "@/lib/persistence/state";
import {
  collectRoleIds,
  collectRoleNames,
} from "@/lib/permissions/session-roles";

export type LocalUser = {
  id: string;
  org_id: string;
  email: string;
  password_hash: string;
  full_name: string;
  /** Primary role (Admin preferred when multi-role). */
  role_id: string;
  role_name: string;
  /** All assigned org roles. Migrated from single role_id when missing. */
  role_ids: string[];
  role_names: string[];
  status: "invited" | "active" | "locked" | "deactivated";
  mfa_required: boolean;
  mfa_secret: string | null;
  failed_login_count: number;
  locked_until: number | null;
  /** Set by admin create/reset: the next login must choose a new password. */
  must_change_password?: boolean;
  /** Workload view capacity (hours/week). Default 40. */
  weekly_capacity_hours?: number;
};

/** Ensure role_ids/role_names exist for single-role rows (seed + live DB). */
export function normalizeLocalUserRoles<T extends LocalUser>(user: T): T {
  const role_ids = collectRoleIds(user);
  const role_names = collectRoleNames(user);
  const primaryId = user.role_id || role_ids[0] || "";
  const primaryName = user.role_name || role_names[0] || "";
  const nextIds =
    role_ids.length > 0 ? role_ids : primaryId ? [primaryId] : [];
  const nextNames =
    role_names.length > 0 ? role_names : primaryName ? [primaryName] : [];
  if (
    user.weekly_capacity_hours == null ||
    !Number.isFinite(user.weekly_capacity_hours)
  ) {
    user.weekly_capacity_hours = 40;
  }
  if (
    user.role_ids?.length === nextIds.length &&
    user.role_names?.length === nextNames.length &&
    nextIds.every((id, i) => user.role_ids?.[i] === id) &&
    nextNames.every((n, i) => user.role_names?.[i] === n) &&
    user.role_id === (user.role_id || primaryId) &&
    user.role_name === (user.role_name || primaryName)
  ) {
    return user;
  }
  user.role_ids = nextIds;
  user.role_names = nextNames;
  if (!user.role_id && primaryId) user.role_id = primaryId;
  if (!user.role_name && primaryName) user.role_name = primaryName;
  return user;
}

function withRoles(user: Omit<LocalUser, "role_ids" | "role_names"> & {
  role_ids?: string[];
  role_names?: string[];
}): LocalUser {
  return normalizeLocalUserRoles({
    ...user,
    role_ids: user.role_ids ?? [user.role_id],
    role_names: user.role_names ?? [user.role_name],
  });
}

export { hashPassword, needsRehash, verifyPassword, verifyPasswordSync };

/**
 * Local users when AUTH_MODE=local (no Docker/Supabase).
 * Seeded accounts keep their existing hashes; the login page does not print them.
 * d3serv@outlook.com uses Password1 (QA only — not shown in the UI).
 *
 * Sample / QA accounts are inserted only on a first-empty database (same gate
 * as CHAG-01). Live Postgres must never re-create @pm-tu.local demo users.
 */
export const DEFAULT_LOCAL_PASSWORD = "Password123!";
const PASS = hashPassword(DEFAULT_LOCAL_PASSWORD);
const PASS_D3SERV = hashPassword("Password1");

/** Fixed UUIDs for first-empty / unit / e2e seeds — not for live office DBs. */
export const LOCAL_USERS: LocalUser[] = [
  withRoles({
    id: "00000000-0000-4000-8000-000000000101",
    org_id: DEMO_ORG_ID,
    email: "admin@pm-tu.local",
    password_hash: PASS,
    full_name: "Anya Admin",
    role_id: "00000000-0000-4000-8000-000000000011",
    role_name: "Admin",
    status: "active",
    mfa_required: true,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  }),
  withRoles({
    id: "00000000-0000-4000-8000-000000000105",
    org_id: DEMO_ORG_ID,
    email: "d3serv@outlook.com",
    password_hash: PASS_D3SERV,
    full_name: "D3serv Admin",
    role_id: "00000000-0000-4000-8000-000000000011",
    role_name: "Admin",
    status: "active",
    mfa_required: true,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  }),
  withRoles({
    id: "00000000-0000-4000-8000-000000000102",
    org_id: DEMO_ORG_ID,
    email: "pm@pm-tu.local",
    password_hash: PASS,
    full_name: "Kevin Ramdial",
    role_id: "00000000-0000-4000-8000-000000000012",
    role_name: "Project Manager",
    status: "active",
    mfa_required: false,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  }),
  withRoles({
    id: "00000000-0000-4000-8000-000000000103",
    org_id: DEMO_ORG_ID,
    email: "site@pm-tu.local",
    password_hash: PASS,
    full_name: "Sara Site",
    role_id: "00000000-0000-4000-8000-000000000014",
    role_name: "Site Staff",
    status: "active",
    mfa_required: false,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  }),
  withRoles({
    id: "00000000-0000-4000-8000-000000000104",
    org_id: DEMO_ORG_ID,
    email: "viewer@pm-tu.local",
    password_hash: PASS,
    full_name: "Vince Viewer",
    role_id: "00000000-0000-4000-8000-000000000015",
    role_name: "Viewer",
    status: "active",
    mfa_required: false,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  }),
];

function seedLocalUsersMap(): Map<string, LocalUser> {
  // Evaluated at init()/applyStoredInit time — live mode stays empty.
  if (!allowDemoSeed()) return new Map();
  return new Map(LOCAL_USERS.map((u) => [u.email.toLowerCase(), { ...u }]));
}

/** DB-backed `users` table (keyed by lower-cased email in memory). */
const runtimeUsers = persistentMap<LocalUser>(
  "users",
  seedLocalUsersMap,
  (u) => u.email.toLowerCase()
);

// First-empty / tests only: fill any LOCAL_USERS rows still missing after init.
// Never run on a live DB — that re-created Anya/Sara/Vince after deletes.
if (allowDemoSeed()) {
  for (const u of LOCAL_USERS) {
    const key = u.email.toLowerCase();
    if (
      !runtimeUsers.has(key) &&
      !Array.from(runtimeUsers.values()).some((x) => x.id === u.id)
    ) {
      runtimeUsers.set(key, { ...u });
    }
  }
}

// Migrate single-role rows loaded from SQL / older in-memory snapshots.
for (const user of runtimeUsers.values()) {
  normalizeLocalUserRoles(user);
}

export function getLocalUser(email: string) {
  const user = runtimeUsers.get(email.toLowerCase()) ?? null;
  if (!user) return null;
  normalizeLocalUserRoles(user);
  if (user.locked_until && user.locked_until <= Date.now()) {
    user.locked_until = null;
    user.failed_login_count = 0;
    if (user.status === "locked") user.status = "active";
    runtimeUsers.set(user.email.toLowerCase(), user);
  }
  return user;
}

export function saveLocalUser(user: LocalUser) {
  normalizeLocalUserRoles(user);
  runtimeUsers.set(user.email.toLowerCase(), user);
  touch("users");
}

/** Remove a user from the in-memory map (SQL delete follows on flush). */
export function deleteLocalUser(userId: string): LocalUser | null {
  const user = listLocalUsers().find((u) => u.id === userId) ?? null;
  if (!user) return null;
  runtimeUsers.delete(user.email.toLowerCase());
  touch("users");
  return user;
}

export function unlockLocalUser(email: string) {
  const user = runtimeUsers.get(email.trim().toLowerCase());
  if (!user) return null;
  user.failed_login_count = 0;
  user.locked_until = null;
  if (user.status === "locked") user.status = "active";
  runtimeUsers.set(user.email.toLowerCase(), user);
  touch("users");
  return user;
}

/** Clear lockouts for all seeded/demo users (local recovery). */
export function unlockAllLocalUsers() {
  for (const user of runtimeUsers.values()) {
    user.failed_login_count = 0;
    user.locked_until = null;
    if (user.status === "locked") user.status = "active";
  }
  touch("users");
  return listLocalUsers().length;
}

export function listLocalUsers() {
  return Array.from(runtimeUsers.values()).map((u) => normalizeLocalUserRoles(u));
}

export function isLocalAuthMode() {
  return (process.env.AUTH_MODE ?? "local") === "local";
}

/** Force-clear every lock field (admin/dev recovery only). */
export function clearAllLocalLockouts() {
  return unlockAllLocalUsers();
}
