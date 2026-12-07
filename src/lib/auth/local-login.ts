import { logAuthEvent } from "@/lib/audit/log";
import { DEFAULT_AUTH_POLICY, isLockoutEnabled } from "@/lib/auth/constants";
import { loginRequiresMfa } from "@/lib/auth/mfa-policy";
import {
  DEFAULT_LOCAL_PASSWORD,
  getLocalUser,
  isLocalAuthMode,
  needsRehash,
  verifyPassword,
  saveLocalUser,
  unlockLocalUser,
} from "@/lib/auth/local-users";
import { hashPasswordAsync } from "@/lib/auth/password";
import { loginIdentifierToEmail } from "@/lib/install/default-admin";
import {
  loginRateLimit,
  noteLoginFailure,
  noteLoginSuccess,
  rateLimitMessage,
} from "@/lib/rate-limit";
import { portalHomeForEmail } from "@/lib/auth/portal-home";
import { safeNextPath } from "@/lib/auth/request-url";
import { passwordLoginAllowed, passwordLoginRefusal } from "@/lib/auth/sso-policy";
import { newSessionId, type SessionPayload } from "@/lib/auth/session";
import { recordSessionStart } from "@/lib/auth/user-sessions";
import { trackRequestForPersistence } from "@/lib/persistence/request";
import { reloadSqlCollections } from "@/lib/persistence/sync";

/** Login only needs the users table — never the full SoT snapshot. */
export const LOGIN_SQL_KEYS = new Set(["users"]);

export type LocalLoginOk = {
  ok: true;
  payload: SessionPayload;
  mfaRequired: boolean;
  next: string;
};

export type LocalLoginFail = { ok: false; error: string };

export type LocalLoginResult = LocalLoginOk | LocalLoginFail;

/**
 * Validate credentials and build a session payload. Callers set the cookie
 * (document POST on a Route Handler for Safari, or `cookies()` for actions).
 */
export async function authenticateLocalLogin(opts: {
  email: string;
  password: string;
  remember: boolean;
  ip: string | null;
  ua: string | null;
  next?: unknown;
}): Promise<LocalLoginResult> {
  // `administrator` (no @) → administrator@edgeprojects.local.
  const email = loginIdentifierToEmail(opts.email);
  const password = opts.password;
  const { ip, ua, remember } = opts;

  if (!email || !password) {
    return { ok: false, error: "Enter your email or username and password." };
  }

  const limited = loginRateLimit(ip, email);
  if (!limited.ok) {
    await logAuthEvent({
      event_type: "login_failed",
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "rate_limited",
    });
    return { ok: false, error: rateLimitMessage(limited) };
  }

  if (!isLocalAuthMode()) {
    return {
      ok: false,
      error:
        "Supabase auth is not configured in this environment. Set AUTH_MODE=local or start Supabase.",
    };
  }

  // Other workers may have created this user. Reload users only — do not
  // await preparePgRequest (flush + full SoT), which hangs login behind
  // live_events / large snapshots.
  await reloadSqlCollections(LOGIN_SQL_KEYS, { force: true });

  const user = getLocalUser(email);
  if (!user) {
    await logAuthEvent({
      event_type: "login_failed",
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "unknown_user",
    });
    noteLoginFailure(ip, email);
    return { ok: false, error: "Invalid email or password." };
  }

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

  if (!(await verifyPassword(password, user.password_hash))) {
    noteLoginFailure(ip, email);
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

  // Microsoft / Google only, apart from administrators (1.43).
  if (!passwordLoginAllowed(user)) {
    await logAuthEvent({
      org_id: user.org_id,
      event_type: "login_failed",
      user_id: user.id,
      email_attempted: email,
      ip,
      user_agent: ua,
      failure_reason: "password_login_off",
    });
    return { ok: false, error: passwordLoginRefusal() };
  }

  noteLoginSuccess(email);
  unlockLocalUser(user.email);
  // Upgrade legacy unsalted SHA-256 rows to scrypt on the first good login.
  if (needsRehash(user.password_hash)) {
    user.password_hash = await hashPasswordAsync(password);
  }
  // Live office databases never allow the shared default password to stick.
  if (
    process.env.PM_TU_REQUIRE_PG === "1" &&
    password === DEFAULT_LOCAL_PASSWORD
  ) {
    user.must_change_password = true;
  }
  saveLocalUser(user);

  const mfaRequired = loginRequiresMfa(user);
  const now = Math.floor(Date.now() / 1000);
  const ttlHours = remember ? 24 * 30 : 12;
  const payload: SessionPayload = {
    sub: user.id,
    email: user.email,
    full_name: user.full_name,
    org_id: user.org_id,
    role_id: user.role_id,
    role_name: user.role_name,
    role_ids: user.role_ids?.length ? [...user.role_ids] : [user.role_id],
    role_names: user.role_names?.length ? [...user.role_names] : [user.role_name],
    status: user.status,
    mfa_required: mfaRequired,
    mfa_ok: !mfaRequired,
    pwd_change: user.must_change_password === true,
    sid: newSessionId(),
    iat: now,
    exp: now + ttlHours * 3600,
  };

  recordSessionStart(payload, { ip, user_agent: ua, remember });
  await trackRequestForPersistence(payload);
  await logAuthEvent({
    org_id: user.org_id,
    event_type: mfaRequired ? "login_mfa_pending" : "login_success",
    user_id: user.id,
    email_attempted: email,
    ip,
    user_agent: ua,
    session_id: payload.sid,
  });

  const next = mfaRequired
    ? "/login/mfa"
    : payload.pwd_change
      ? "/account/password"
      : (portalHomeForEmail(user.email) ?? safeNextPath(opts.next));
  return { ok: true, payload, mfaRequired, next };
}
