/**
 * The default Admin of a standalone install (`PM_TU_PROVISION=standalone`,
 * set by install/install.sh on a new machine).
 *
 * On a database with no people at all, boot creates one Admin who signs in
 * as `administrator` and must choose a new password at that first sign-in.
 * The installer makes a random first password, shows it once and passes only
 * its hash (`PM_TU_ADMIN_PASSWORD_HASH`), so every worker writes the same row
 * and the password itself is stored nowhere. Without a hash no account is
 * made: scripts/ops/new-customer-admin.mjs gives a setup link instead.
 * A database that already has anyone (an upgrade of an earlier install) is
 * never touched.
 */

import {
  getLocalUser,
  listLocalUsers,
  saveLocalUser,
  type LocalUser,
} from "@/lib/auth/local-users";
import { isStandaloneProvision } from "@/lib/install/config";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { ensureLiveRoles, findLiveRole } from "@/modules/users/roles-store";

/** Local accounts without an `@` sign in as `<name>@` this domain. */
export const USERNAME_EMAIL_DOMAIN = "edgeprojects.local";
export const DEFAULT_ADMIN_USERNAME = "administrator";
export const DEFAULT_ADMIN_EMAIL = `${DEFAULT_ADMIN_USERNAME}@${USERNAME_EMAIL_DOMAIN}`;
/** Fixed id: every worker booting at once writes the same row, not one each. */
export const DEFAULT_ADMIN_ID = "00000000-0000-4000-8000-0000000001a0";

/** Same format as hashPassword() writes. */
const HASH_RE = /^scrypt\$\d+\$\d+\$\d+\$[\w-]{22}\$[\w-]{43}$/;

/** `administrator` → `administrator@edgeprojects.local`; emails unchanged. */
export function loginIdentifierToEmail(raw: string): string {
  const id = raw.trim().toLowerCase();
  if (!id || id.includes("@")) return id;
  return `${id}@${USERNAME_EMAIL_DOMAIN}`;
}

export function ensureDefaultAdmin(
  opts: { force?: boolean } = {}
): { created: boolean; user?: LocalUser } {
  if (!opts.force && !isStandaloneProvision()) return { created: false };
  if (listLocalUsers().length > 0 || getLocalUser(DEFAULT_ADMIN_EMAIL)) {
    return { created: false };
  }
  const passwordHash = (process.env.PM_TU_ADMIN_PASSWORD_HASH ?? "").trim();
  if (!HASH_RE.test(passwordHash)) {
    console.error(
      "[install] no administrator created: PM_TU_ADMIN_PASSWORD_HASH is missing or not valid. " +
        "For a setup link, run in the app container: node scripts/ops/new-customer-admin.mjs " +
        `--email ${DEFAULT_ADMIN_EMAIL} --name Administrator`
    );
    return { created: false };
  }
  ensureLiveRoles();
  const admin = findLiveRole("Admin");
  if (!admin) {
    console.error("[install] no Admin role yet; cannot create administrator");
    return { created: false };
  }
  const user: LocalUser = {
    id: DEFAULT_ADMIN_ID,
    org_id: DEMO_ORG_ID,
    email: DEFAULT_ADMIN_EMAIL,
    password_hash: passwordHash,
    must_change_password: true,
    full_name: "Administrator",
    role_id: admin.id,
    role_name: admin.name,
    role_ids: [admin.id],
    role_names: [admin.name],
    status: "active",
    // Same rule as any Admin: MFA applies once the org turns it on.
    mfa_required: true,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  };
  saveLocalUser(user);
  return { created: true, user };
}
