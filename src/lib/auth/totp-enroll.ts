const TTL_MS = 10 * 60 * 1000;

const pending = new Map<string, { secret: string; exp: number }>();

export function beginTotpEnrollment(userId: string, secret: string) {
  pending.set(userId, { secret, exp: Date.now() + TTL_MS });
}

export function peekTotpEnrollment(userId: string): string | null {
  const row = pending.get(userId);
  if (!row) return null;
  if (row.exp < Date.now()) {
    pending.delete(userId);
    return null;
  }
  return row.secret;
}

export function takeTotpEnrollment(userId: string): string | null {
  const secret = peekTotpEnrollment(userId);
  if (secret) pending.delete(userId);
  return secret;
}

export function clearTotpEnrollment(userId: string) {
  pending.delete(userId);
}
