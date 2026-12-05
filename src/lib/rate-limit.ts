/**
 * Fixed-window in-memory rate limiter (per worker process).
 *
 * The cluster round-robins requests, so the effective limit is roughly
 * `limit × workers`. That still turns an unbounded password / 2FA guess
 * loop into a handful of tries per minute, and account lockout
 * (DEFAULT_AUTH_POLICY) remains the cross-worker backstop.
 */

type Bucket = { count: number; resetAt: number };

const KEY = Symbol.for("pm-tu.rate-limit");
type G = typeof globalThis & { [KEY]?: Map<string, Bucket> };

function buckets(): Map<string, Bucket> {
  const g = globalThis as G;
  if (!g[KEY]) g[KEY] = new Map();
  return g[KEY];
}

let lastSweep = 0;
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets()) if (b.resetAt <= now) buckets().delete(k);
}

export type RateLimitResult =
  { ok: true } | { ok: false; retryAfterSec: number };

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now()
): RateLimitResult {
  sweep(now);
  const map = buckets();
  const b = map.get(key);
  if (!b || b.resetAt <= now) {
    map.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }
  b.count += 1;
  if (b.count > limit) {
    return { ok: false, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
  }
  return { ok: true };
}

const LOGIN_WINDOW_MS = 5 * 60_000;
const LOGIN_FAILS_PER_EMAIL = 10;
/** Offices share one NAT address — only *failed* attempts count here. */
const LOGIN_FAILS_PER_IP = 50;

function peek(key: string, now = Date.now()) {
  const b = buckets().get(key);
  return b && b.resetAt > now ? b : null;
}

/**
 * Login guard. Only failed attempts count (a busy office signing in at 8am
 * must never trip it); a successful login clears that email's counter.
 */
export function loginRateLimit(ip: string | null, email: string): RateLimitResult {
  const now = Date.now();
  for (const [key, limit] of [
    [`login:ip:${ip ?? "unknown"}`, LOGIN_FAILS_PER_IP],
    [`login:email:${email.trim().toLowerCase()}`, LOGIN_FAILS_PER_EMAIL],
  ] as const) {
    const b = peek(key, now);
    if (b && b.count >= limit) {
      return { ok: false, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
    }
  }
  return { ok: true };
}

export function noteLoginFailure(ip: string | null, email: string) {
  rateLimit(`login:ip:${ip ?? "unknown"}`, Number.MAX_SAFE_INTEGER, LOGIN_WINDOW_MS);
  rateLimit(`login:email:${email.trim().toLowerCase()}`, Number.MAX_SAFE_INTEGER, LOGIN_WINDOW_MS);
}

export function noteLoginSuccess(email: string) {
  buckets().delete(`login:email:${email.trim().toLowerCase()}`);
}

/** 2FA codes: 6 digits, so keep guesses tight — 5 per session per 5 minutes. */
export function mfaRateLimit(sessionId: string): RateLimitResult {
  return rateLimit(`mfa:${sessionId}`, 5, 5 * 60_000);
}

export function rateLimitMessage(r: { retryAfterSec: number }) {
  const mins = Math.max(1, Math.ceil(r.retryAfterSec / 60));
  return `Too many attempts. Try again in ${mins} minute(s).`;
}

/** Test helper. */
export function resetRateLimits() {
  buckets().clear();
}
