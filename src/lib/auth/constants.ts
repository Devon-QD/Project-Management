export const SESSION_COOKIE = "pm_tu_session";
export const IDLE_WARNING_SECONDS = 60;

function authMode() {
  return process.env.AUTH_MODE ?? "local";
}

/** Runtime check — never trust a module-load snapshot of AUTH_MODE. */
export function isLocalAuthRuntime() {
  return authMode() === "local";
}

/** Account lockout is off in local demo; on only for supabase mode. */
export function isLockoutEnabled() {
  return !isLocalAuthRuntime();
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
