/**
 * Activity slides the idle timeout: the new expiry is at most two idle windows
 * from now, and never more than one idle window past what was left.
 * Null when the session has already expired.
 */
export function slidSessionExpiry(expUnix: number, nowUnix: number, idleMinutes: number): number | null {
  const remaining = expUnix - nowUnix;
  if (remaining <= 0) return null;
  const idle = idleMinutes * 60;
  return nowUnix + Math.min(idle * 2, remaining + idle);
}
