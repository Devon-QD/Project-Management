"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { logAuthEvent, logAudit } from "@/lib/audit/log";
import {
  DEFAULT_AUTH_POLICY,
  SESSION_COOKIE,
  SIGNED_OUT_PATH,
  sessionCookieOptions,
} from "@/lib/auth/constants";
import { authenticateLocalLogin } from "@/lib/auth/local-login";
import {
  getLocalUser,
  hashPassword,
  isLocalAuthMode,
  saveLocalUser,
} from "@/lib/auth/local-users";
import {
  signSession,
  verifySession,
  type SessionPayload,
} from "@/lib/auth/session";
import {
  listUserSessions,
  revokeUserSession,
  touchSession,
} from "@/lib/auth/user-sessions";
import { LOGIN_SQL_KEYS } from "@/lib/auth/local-login";
import { trackRequestForPersistence } from "@/lib/persistence/request";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { extractClientIp, extractUserAgent } from "@/lib/request-context";
import {
  isLocalMfaBypassEnabled,
  LOCAL_MFA_FALLBACK_CODE,
  verifyTotp,
} from "@/lib/auth/totp";
import { portalHomeForEmail } from "@/lib/auth/portal-home";

export type AuthResult =
  | { ok: true; mfaRequired?: boolean; next?: string }
  | { ok: false; error: string };

async function setSessionCookie(payload: SessionPayload) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession(payload), sessionCookieOptions(payload.exp));
}

/** Signed cookie whose server-side session row was revoked. */
const readSession = cache(
  async (): Promise<{ session: SessionPayload | null; revoked: boolean }> => {
    const jar = await cookies();
    const verified = await verifySession(jar.get(SESSION_COOKIE)?.value);
    let session = verified;
    let revoked = false;
    if (verified) {
      let ip: string | null = null;
      let ua: string | null = null;
      try {
        const h = await headers();
        ip = extractClientIp(h);
        ua = extractUserAgent(h);
      } catch {
        // no request headers (e.g. build-time render)
      }
      if (!touchSession(verified, { ip, user_agent: ua })) {
        session = null;
        revoked = true;
      }
    }
    await trackRequestForPersistence(session);
    return { session, revoked };
  }
);

/** Overlay live role_ids/names so Admin dual-role edits apply without re-login. */
function withLiveRoles(session: SessionPayload): SessionPayload {
  const live = getLocalUser(session.email);
  if (!live) {
    return {
      ...session,
      role_ids: session.role_ids?.length ? session.role_ids : [session.role_id],
      role_names: session.role_names?.length
        ? session.role_names
        : [session.role_name],
    };
  }
  return {
    ...session,
    full_name: live.full_name?.trim() || session.full_name,
    role_id: live.role_id,
    role_name: live.role_name,
    role_ids: live.role_ids?.length ? live.role_ids : [live.role_id],
    role_names: live.role_names?.length ? live.role_names : [live.role_name],
    status: live.status,
  };
}

export const getSession = cache(async (): Promise<SessionPayload | null> => {
  const session = (await readSession()).session;
  return session ? withLiveRoles(session) : null;
});


/**
 * When an admin renames the signed-in user, refresh the session cookie so the
 * AppShell profile badge initials/name update without a re-login.
 * Prefer passing the already-loaded action session to avoid React cache() staleness.
 */
export async function syncSessionFullName(
  userId: string,
  full_name: string,
  session?: SessionPayload | null
): Promise<boolean> {
  // Prefer the action's session for identity (avoids React cache() races), but
  // always re-read the cookie for the payload we mutate so we never write a
  // stale pre-login snapshot after concurrent MFA/session touches.
  const jar = await cookies();
  const fromCookie = await verifySession(jar.get(SESSION_COOKIE)?.value);
  const identity = session ?? fromCookie;
  if (!identity || identity.sub !== userId) return false;
  const active = fromCookie ?? identity;
  if (active.full_name === full_name) return true;
  await setSessionCookie({ ...active, full_name });
  return true;
}

export async function requireSession(): Promise<SessionPayload> {
  const { session, revoked } = await readSession();
  if (revoked) redirect(SIGNED_OUT_PATH);
  if (!session) redirect("/login");
  if (session.mfa_required && !session.mfa_ok) redirect("/login/mfa");
  return withLiveRoles(session);
}

export async function loginAction(formData: FormData): Promise<AuthResult> {
  const headerMap = await headers();
  const result = await authenticateLocalLogin({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    remember: formData.get("remember") === "on",
    ip: extractClientIp(headerMap),
    ua: extractUserAgent(headerMap),
    next: formData.get("next"),
  });
  if (!result.ok) return result;
  await setSessionCookie(result.payload);
  if (result.mfaRequired) {
    return { ok: true, mfaRequired: true, next: result.next };
  }
  return { ok: true, next: result.next };
}

function localMfaAccepted(user: { mfa_secret: string | null } | null, code: string) {
  if (isLocalMfaBypassEnabled() && code === LOCAL_MFA_FALLBACK_CODE) return true;
  if (user?.mfa_secret) return verifyTotp(user.mfa_secret, code);
  // Seeded local accounts have no TOTP secret yet — accept the well-known
  // fallback so QA (d3serv / Password1 / 123456) still works.
  return code === LOCAL_MFA_FALLBACK_CODE;
}

export async function completeMfaAction(formData: FormData): Promise<AuthResult> {
  const code = String(formData.get("code") ?? "").trim();
  const session = await getSession();
  if (!session) return { ok: false, error: "Session expired. Sign in again." };

  await reloadSqlCollections(LOGIN_SQL_KEYS, { force: true });
  const headerMap = await headers();
  const user = getLocalUser(session.email);
  if (!localMfaAccepted(user, code)) {
    await logAuthEvent({
      org_id: session.org_id,
      event_type: "mfa_failed",
      user_id: session.sub,
      email_attempted: session.email,
      ip: extractClientIp(headerMap),
      user_agent: extractUserAgent(headerMap),
      failure_reason: "bad_code",
      session_id: session.sid,
    });
    return { ok: false, error: "Invalid authenticator code." };
  }

  await setSessionCookie({ ...session, mfa_ok: true });
  await logAuthEvent({
    org_id: session.org_id,
    event_type: "mfa_success",
    user_id: session.sub,
    email_attempted: session.email,
    ip: extractClientIp(headerMap),
    user_agent: extractUserAgent(headerMap),
    session_id: session.sid,
  });
  return { ok: true, next: portalHomeForEmail(session.email) ?? "/projects" };
}

export async function logoutAction() {
  const session = await getSession();
  const headerMap = await headers();
  if (session) {
    await logAuthEvent({
      org_id: session.org_id,
      event_type: "logout",
      user_id: session.sub,
      email_attempted: session.email,
      ip: extractClientIp(headerMap),
      user_agent: extractUserAgent(headerMap),
      session_id: session.sid,
    });
    await logAudit({
      session,
      org_id: session.org_id,
      action: "logout",
      entity_type: "session",
      entity_id: session.sid,
      entity_label: session.email,
    });
    revokeUserSession(session.sid, session.full_name, "logout");
  }
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

export type ChangePasswordFormState = {
  status: "idle" | "error" | "success";
  message: string;
  fieldErrors?: Record<string, string>;
};

export async function changePasswordAction(
  _previous: ChangePasswordFormState,
  formData: FormData
): Promise<ChangePasswordFormState> {
  const session = await getSession();
  if (!session) {
    return { status: "error", message: "Session expired. Sign in again." };
  }

  if (!isLocalAuthMode()) {
    return {
      status: "error",
      message:
        "Password changes require local auth in this environment. Set AUTH_MODE=local.",
    };
  }

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");
  const minLen = DEFAULT_AUTH_POLICY.password_min_length;
  const fieldErrors: Record<string, string> = {};

  if (!currentPassword) {
    fieldErrors.currentPassword = "Enter your current password.";
  }
  if (newPassword.length < minLen) {
    fieldErrors.newPassword = `New password must be at least ${minLen} characters.`;
  }
  if (newPassword !== confirmPassword) {
    fieldErrors.confirmPassword = "New password and confirmation do not match.";
  }
  if (
    newPassword.length >= minLen &&
    currentPassword &&
    newPassword === currentPassword
  ) {
    fieldErrors.newPassword =
      "Choose a password that is different from your current one.";
  }
  if (Object.keys(fieldErrors).length > 0) {
    return {
      status: "error",
      message: "Review the highlighted password fields.",
      fieldErrors,
    };
  }

  const user = getLocalUser(session.email);
  if (!user || user.id !== session.sub) {
    return { status: "error", message: "Account not found." };
  }

  if (user.password_hash !== hashPassword(currentPassword)) {
    return {
      status: "error",
      message: "Current password is incorrect.",
      fieldErrors: { currentPassword: "Current password is incorrect." },
    };
  }

  user.password_hash = hashPassword(newPassword);
  saveLocalUser(user);
  await flushPersistence(null);
  for (const other of listUserSessions({ orgId: session.org_id, userId: user.id })) {
    if (other.sid !== session.sid) revokeUserSession(other.sid, session.full_name, "password_change");
  }

  const headerMap = await headers();
  await logAudit({
    session,
    org_id: session.org_id,
    action: "password_change",
    entity_type: "user",
    entity_id: user.id,
    entity_label: user.email,
  });
  await logAuthEvent({
    org_id: session.org_id,
    event_type: "password_change",
    user_id: user.id,
    email_attempted: user.email,
    ip: extractClientIp(headerMap),
    user_agent: extractUserAgent(headerMap),
    session_id: session.sid,
  });

  return { status: "success", message: "Your password has been updated." };
}

export async function touchSessionAction(): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session) return { ok: false };
  const now = Math.floor(Date.now() / 1000);
  const remaining = session.exp - now;
  if (remaining <= 0) return { ok: false };
  const idle = DEFAULT_AUTH_POLICY.idle_timeout_minutes * 60;
  await setSessionCookie({
    ...session,
    exp: now + Math.min(idle * 2, remaining + idle),
  });
  return { ok: true };
}
