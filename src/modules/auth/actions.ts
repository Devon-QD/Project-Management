"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { logAuthEvent, logAudit } from "@/lib/audit/log";
import {
  DEFAULT_AUTH_POLICY,
  SESSION_COOKIE,
  isLockoutEnabled,
} from "@/lib/auth/constants";
import {
  clearAllLocalLockouts,
  getLocalUser,
  hashPassword,
  isLocalAuthMode,
  saveLocalUser,
  unlockLocalUser,
} from "@/lib/auth/local-users";
import {
  newSessionId,
  signSession,
  verifySession,
  type SessionPayload,
} from "@/lib/auth/session";
import { extractClientIp, extractUserAgent } from "@/lib/request-context";

export type AuthResult =
  | { ok: true; mfaRequired?: boolean }
  | { ok: false; error: string };

function sessionCookieSecure() {
  // next start sets NODE_ENV=production; local AUTH_MODE still serves plain HTTP
  // (127.0.0.1 / localhost). Secure cookies there are fragile across hosts.
  if ((process.env.AUTH_MODE ?? "local") === "local") return false;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  if (appUrl.startsWith("https://")) return true;
  return process.env.NODE_ENV === "production";
}

async function setSessionCookie(payload: SessionPayload) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: sessionCookieSecure(),
    path: "/",
    expires: new Date(payload.exp * 1000),
  });
}

export const getSession = cache(async (): Promise<SessionPayload | null> => {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value);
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
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mfa_required && !session.mfa_ok) redirect("/login/mfa");
  return session;
}

export async function loginAction(formData: FormData): Promise<AuthResult> {
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(formData.get("password") ?? "");
  const remember = formData.get("remember") === "on";
  const headerMap = await headers();
  const ip = extractClientIp(headerMap);
  const ua = extractUserAgent(headerMap);

  if (!email || !password) {
    return { ok: false, error: "Enter email and password." };
  }
  // Do not enforce password_min_length on login — that rule is for create/reset.
  // Seeded accounts (e.g. d3serv@outlook.com / Password1) must still authenticate.

  if (!isLocalAuthMode()) {
    return {
      ok: false,
      error:
        "Supabase auth is not configured in this environment. Set AUTH_MODE=local or start Supabase.",
    };
  }

  // Local demo: wipe every lockout before auth so no leftover state can block.
  clearAllLocalLockouts();

  const user = getLocalUser(email);
  if (!user) {
    await logAuthEvent({
      event_type: "login_failed",
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "unknown_user",
    });
    return { ok: false, error: "Invalid email or password." };
  }

  // Never treat "locked" status as a hard block in local mode.
  unlockLocalUser(user.email);

  if (user.status === "deactivated") {
    await logAuthEvent({
      org_id: user.org_id,
      event_type: "login_failed",
      user_id: user.id,
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "deactivated",
    });
    return { ok: false, error: "This account is deactivated." };
  }

  // Hard-disabled in local mode via isLockoutEnabled() (runtime AUTH_MODE).
  if (
    isLockoutEnabled() &&
    user.locked_until &&
    user.locked_until > Date.now()
  ) {
    const mins = Math.ceil((user.locked_until - Date.now()) / 60_000);
    await logAuthEvent({
      org_id: user.org_id,
      event_type: "login_failed",
      user_id: user.id,
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "locked",
    });
    return {
      ok: false,
      error: `Account locked. Try again in ${mins} minute(s).`,
    };
  }

  if (user.password_hash !== hashPassword(password)) {
    if (isLockoutEnabled()) {
      user.failed_login_count += 1;
      if (user.failed_login_count >= DEFAULT_AUTH_POLICY.lockout_attempts) {
        user.status = "locked";
        user.locked_until =
          Date.now() + DEFAULT_AUTH_POLICY.lockout_minutes * 60_000;
        user.failed_login_count = 0;
        saveLocalUser(user);
        await logAuthEvent({
          org_id: user.org_id,
          event_type: "login_failed",
          user_id: user.id,
          email_attempted: email,
          ip,
          user_agent: ua,
          failure_reason: "bad_password_lockout",
        });
        return {
          ok: false,
          error: `Too many failed attempts. Locked for ${DEFAULT_AUTH_POLICY.lockout_minutes} minutes.`,
        };
      }
      saveLocalUser(user);
    }
    await logAuthEvent({
      org_id: user.org_id,
      event_type: "login_failed",
      user_id: user.id,
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "bad_password",
    });
    return { ok: false, error: "Invalid email or password." };
  }

  unlockLocalUser(user.email);
  saveLocalUser(user);

  const now = Math.floor(Date.now() / 1000);
  const ttlHours = remember ? 24 * 30 : 12;
  const payload: SessionPayload = {
    sub: user.id,
    email: user.email,
    full_name: user.full_name,
    org_id: user.org_id,
    role_id: user.role_id,
    role_name: user.role_name,
    status: user.status,
    mfa_required: user.mfa_required,
    mfa_ok: !user.mfa_required,
    sid: newSessionId(),
    iat: now,
    exp: now + ttlHours * 3600,
  };

  await setSessionCookie(payload);
  await logAuthEvent({
    org_id: user.org_id,
    event_type: user.mfa_required ? "login_mfa_pending" : "login_success",
    user_id: user.id,
    email_attempted: email,
    ip,
    user_agent: ua,
  });

  if (user.mfa_required) {
    return { ok: true, mfaRequired: true };
  }
  return { ok: true };
}

export async function completeMfaAction(formData: FormData): Promise<AuthResult> {
  const code = String(formData.get("code") ?? "").trim();
  const session = await getSession();
  if (!session) return { ok: false, error: "Session expired. Sign in again." };

  const headerMap = await headers();
  if (code !== "123456") {
    await logAuthEvent({
      org_id: session.org_id,
      event_type: "mfa_failed",
      user_id: session.sub,
      email_attempted: session.email,
      ip: extractClientIp(headerMap),
      user_agent: extractUserAgent(headerMap),
      failure_reason: "bad_code",
    });
    return { ok: false, error: "Invalid code. Use 123456 in local mode." };
  }

  await setSessionCookie({ ...session, mfa_ok: true });
  await logAuthEvent({
    org_id: session.org_id,
    event_type: "mfa_success",
    user_id: session.sub,
    email_attempted: session.email,
    ip: extractClientIp(headerMap),
    user_agent: extractUserAgent(headerMap),
  });
  return { ok: true };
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
    });
    await logAudit({
      session,
      org_id: session.org_id,
      action: "logout",
      entity_type: "session",
      entity_id: session.sid,
      entity_label: session.email,
    });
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
