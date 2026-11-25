export const SESSION_COOKIE = "pm_tu_session";
export const IDLE_WARNING_SECONDS = 60;

export const DEFAULT_AUTH_POLICY = {
  lockout_attempts: 5,
  /** Local demo uses a short lock; Supabase mode keeps 15. */
  lockout_minutes: (process.env.AUTH_MODE ?? "local") === "supabase" ? 15 : 2,
  idle_timeout_minutes: 30,
  password_min_length: 12,
};
