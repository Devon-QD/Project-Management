import { publicUrlIsHttps } from "@/lib/install/config";

export const SESSION_COOKIE = "pm_tu_session";
export const IDLE_WARNING_SECONDS = 60;
/** Clears a revoked session cookie; /login itself would bounce a signed cookie to /. */
export const SIGNED_OUT_PATH = "/api/auth/signed-out";

function authMode() {
  return process.env.AUTH_MODE ?? "local";
}

/** Runtime check — never trust a module-load snapshot of AUTH_MODE. */
export function isLocalAuthRuntime() {
  return authMode() === "local";
}

/**
 * Session cookie `Secure` flag. Test-bench HTTP (`PM_TU_TLS=0`) stays
 * insecure so phones/laptops on the LAN can log in without a CA. Production
 * Caddy (`PM_TU_TLS=1` or an https PM_TU_PUBLIC_URL / NEXT_PUBLIC_APP_URL) sets Secure even
 * though AUTH_MODE stays local.
 */
export function sessionCookieSecure() {
  const tls = (process.env.PM_TU_TLS ?? "").toLowerCase();
  if (tls === "0" || tls === "off" || tls === "false") return false;
  if (tls === "1" || tls === "on" || tls === "true") return true;
  // PM_TU_PUBLIC_URL (runtime) first, then the build-time NEXT_PUBLIC_APP_URL.
  if (publicUrlIsHttps()) return true;
  if (authMode() === "local") return false;
  return process.env.NODE_ENV === "production";
}

/**
 * Host-only session cookie. Safari 26 drops Secure cookies set from a
 * fetch/Server Action on IP origins; document POST + Max-Age is reliable.
 * Never set `domain` (IP Domain attributes are invalid and Safari rejects them).
 */
export function sessionCookieOptions(expUnix: number) {
  const maxAge = Math.max(60, expUnix - Math.floor(Date.now() / 1000));
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
    secure: sessionCookieSecure(),
    path: "/",
    maxAge,
    expires: new Date(expUnix * 1000),
  };
}

/**
 * Account lockout is on by default, including AUTH_MODE=local.
 * Set PM_TU_LOCKOUT=off only for an explicit local-dev bypass
 * (`npm run prod:restart` does not set that).
 */
export function isLockoutEnabled() {
  const override = (process.env.PM_TU_LOCKOUT ?? "").toLowerCase();
  if (override === "off" || override === "0" || override === "false") return false;
  return true;
}

export const DEFAULT_AUTH_POLICY = {
  get lockout_attempts() {
    return isLockoutEnabled() ? 5 : Number.MAX_SAFE_INTEGER;
  },
  get lockout_minutes() {
    return isLockoutEnabled() ? 15 : 0;
  },
  get lockout_enabled() {
    return isLockoutEnabled();
  },
  idle_timeout_minutes: 30,
  password_min_length: 12,
};
