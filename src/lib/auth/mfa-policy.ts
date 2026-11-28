import { isOrgMfaEnabled } from "@/lib/org/settings-store";

/**
 * Login-time 2FA: org switch (default off) AND either the user's mfa_required
 * flag or a stored TOTP secret. Admins stay marked required on the user row;
 * the org gate is what actually sends anyone to /login/mfa.
 */
export function loginRequiresMfa(user: {
  org_id: string;
  mfa_required: boolean;
  mfa_secret?: string | null;
}): boolean {
  if (!isOrgMfaEnabled(user.org_id)) return false;
  return Boolean(user.mfa_required) || Boolean(user.mfa_secret);
}
