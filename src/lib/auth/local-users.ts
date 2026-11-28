import { hashPassword } from "@/lib/auth/password";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { persistentMap, touch } from "@/lib/persistence/state";

export type LocalUser = {
  id: string;
  org_id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role_id: string;
  role_name: string;
  status: "invited" | "active" | "locked" | "deactivated";
  mfa_required: boolean;
  mfa_secret: string | null;
  failed_login_count: number;
  locked_until: number | null;
};

export { hashPassword };

/**
 * Local users when AUTH_MODE=local (no Docker/Supabase).
 * Seeded accounts keep their existing hashes; the login page does not print them.
 * d3serv@outlook.com uses Password1 (QA only — not shown in the UI).
 */
export const DEFAULT_LOCAL_PASSWORD = "Password123!";
const PASS = hashPassword(DEFAULT_LOCAL_PASSWORD);
const PASS_D3SERV = hashPassword("Password1");

export const LOCAL_USERS: LocalUser[] = [
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
];

/** DB-backed `users` table (keyed by lower-cased email in memory). */
const runtimeUsers = persistentMap<LocalUser>(
  "users",
  () => new Map(LOCAL_USERS.map((u) => [u.email.toLowerCase(), { ...u }])),
  (u) => u.email.toLowerCase()
);

// Seed accounts added to LOCAL_USERS later are inserted; existing rows win.
for (const u of LOCAL_USERS) {
  const key = u.email.toLowerCase();
  if (!runtimeUsers.has(key) && !Array.from(runtimeUsers.values()).some((x) => x.id === u.id)) {
    runtimeUsers.set(key, { ...u });
  }
}

export function getLocalUser(email: string) {
  const user = runtimeUsers.get(email.toLowerCase()) ?? null;
  if (user?.locked_until && user.locked_until <= Date.now()) {
    user.locked_until = null;
    user.failed_login_count = 0;
    if (user.status === "locked") user.status = "active";
    runtimeUsers.set(user.email.toLowerCase(), user);
  }
  return user;
}

export function saveLocalUser(user: LocalUser) {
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
  return user;
}

/** Clear lockouts for all seeded/demo users (local recovery). */
export function unlockAllLocalUsers() {
  for (const user of runtimeUsers.values()) {
    user.failed_login_count = 0;
    user.locked_until = null;
    if (user.status === "locked") user.status = "active";
  }
  return listLocalUsers().length;
}

export function listLocalUsers() {
  return Array.from(runtimeUsers.values());
}

export function isLocalAuthMode() {
  return (process.env.AUTH_MODE ?? "local") === "local";
}

/** Force-clear every lock field (admin/dev recovery only). */
export function clearAllLocalLockouts() {
  return unlockAllLocalUsers();
}
