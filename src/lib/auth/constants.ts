export const SESSION_COOKIE = "pm_tu_session";
export const IDLE_WARNING_SECONDS = 60;

const isLocalAuth = (process.env.AUTH_MODE ?? "local") === "local";

export const DEFAULT_AUTH_POLICY = {
  /** Local demo: lockout disabled (never trips). Supabase: 5 attempts. */
  lockout_attempts: isLocalAuth ? Number.MAX_SAFE_INTEGER : 5,
  lockout_minutes: isLocalAuth ? 0 : 15,
  /** When false, login ignores locked_until / lockout entirely. */
  lockout_enabled: !isLocalAuth,
  idle_timeout_minutes: 30,
  password_min_length: 12,
};
