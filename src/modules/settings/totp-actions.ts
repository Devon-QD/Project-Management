"use server";

import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit/log";
import { getLocalUser } from "@/lib/auth/local-users";
import { clearTotpEnrollment } from "@/lib/auth/totp-enroll";
import {
  formatTotpSecret,
  generateTotpSecret,
  otpauthUri,
  verifyTotp,
} from "@/lib/auth/totp";
import { orgDisplayName } from "@/lib/org/settings-store";
import { requirePermission } from "@/lib/permissions/check";
import { flushPersistence, preparePgRequest } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { setUserTotpSecret } from "@/modules/users/store";

async function requireSecuritySession() {
  const session = await requireSession();
  try {
    await requirePermission(session, "settings.manage");
  } catch {
    return { session: null, error: "Permission denied" as const };
  }
  return { session, error: null };
}

export async function beginTotpEnrollmentAction() {
  const { session, error } = await requireSecuritySession();
  if (!session) return { ok: false as const, error: error ?? "Permission denied" };

  await preparePgRequest(null, { forceReload: true });
  const user = getLocalUser(session.email);
  if (!user) return { ok: false as const, error: "Not found" };
  if (user.mfa_secret) {
    return { ok: false as const, error: "Authenticator is already set up." };
  }

  const secret = generateTotpSecret();
  const issuer = orgDisplayName(session.org_id);
  return {
    ok: true as const,
    secret,
    formatted: formatTotpSecret(secret),
    otpauth: otpauthUri({ secret, account: session.email, issuer }),
  };
}

export async function confirmTotpEnrollmentAction(code: string, secret: string) {
  const { session, error } = await requireSecuritySession();
  if (!session) return { ok: false as const, error: error ?? "Permission denied" };

  const cleaned = String(secret ?? "")
    .replace(/[\s=-]/g, "")
    .toUpperCase();
  if (!/^[A-Z2-7]{32}$/.test(cleaned)) {
    return { ok: false as const, error: "Setup expired. Start again." };
  }
  if (!verifyTotp(cleaned, code)) {
    return { ok: false as const, error: "Invalid authenticator code." };
  }
  await preparePgRequest(null, { forceReload: true });
  const user = getLocalUser(session.email);
  if (!user) return { ok: false as const, error: "Not found" };
  if (user.mfa_secret) {
    return { ok: false as const, error: "Authenticator is already set up." };
  }
  const result = setUserTotpSecret(session.sub, cleaned);
  if ("error" in result) return { ok: false as const, error: result.error };
  await flushPersistence(null);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "user_totp_enabled",
    entity_type: "user",
    entity_id: session.sub,
    entity_label: session.email,
    after_data: { totp_enrolled: true },
    changed_fields: ["mfa_secret"],
  });
  revalidatePath("/settings/security");
  return { ok: true as const };
}

export async function cancelTotpEnrollmentAction() {
  const session = await requireSession();
  clearTotpEnrollment(session.sub);
  return { ok: true as const };
}

export async function disableTotpAction(code: string) {
  const { session, error } = await requireSecuritySession();
  if (!session) return { ok: false as const, error: error ?? "Permission denied" };

  await preparePgRequest(null, { forceReload: true });
  const user = getLocalUser(session.email);
  if (!user?.mfa_secret) {
    return { ok: false as const, error: "Authenticator is not set up." };
  }
  if (!verifyTotp(user.mfa_secret, code)) {
    return { ok: false as const, error: "Invalid authenticator code." };
  }
  const result = setUserTotpSecret(session.sub, null);
  if ("error" in result) return { ok: false as const, error: result.error };
  await flushPersistence(null);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "user_totp_disabled",
    entity_type: "user",
    entity_id: session.sub,
    entity_label: session.email,
    after_data: { totp_enrolled: false },
    changed_fields: ["mfa_secret"],
  });
  revalidatePath("/settings/security");
  return { ok: true as const };
}
