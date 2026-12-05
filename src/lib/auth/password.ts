/**
 * Local password hashing (Node only, never the Edge).
 *
 * Format: `scrypt$<N>$<r>$<p>$<salt b64url>$<hash b64url>` — salted and slow,
 * so a leaked users table cannot be reversed with lookup tables.
 *
 * Legacy rows hold an unsalted SHA-256 hex digest. `verifyPassword` still
 * accepts them and `needsRehash` reports them so login upgrades the row.
 */

import {
  createHash,
  randomBytes,
  scrypt as scryptCb,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const N = 16384;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;
const PREFIX = "scrypt";

const LEGACY_SHA256_RE = /^[0-9a-f]{64}$/;

function b64url(buf: Buffer) {
  return buf.toString("base64url");
}

function encode(salt: Buffer, hash: Buffer) {
  return [PREFIX, N, R, P, b64url(salt), b64url(hash)].join("$");
}

/** Hash a new password (sync — admin/create paths only, ~50 ms). */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_LEN);
  const hash = scryptSync(password, salt, KEY_LEN, { N, r: R, p: P });
  return encode(salt, hash);
}

/** Async hash for request paths so the event loop is not blocked. */
export function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, KEY_LEN, { N, r: R, p: P }, (err, hash) => {
      if (err) reject(err);
      else resolve(encode(salt, hash));
    });
  });
}

function legacySha256(password: string) {
  return createHash("sha256").update(password).digest("hex");
}

function safeEqual(a: Buffer, b: Buffer) {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Constant-time check against either the scrypt or the legacy SHA-256 format. */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined
): Promise<boolean> {
  if (!stored) return false;
  if (LEGACY_SHA256_RE.test(stored)) {
    return safeEqual(
      Buffer.from(legacySha256(password), "hex"),
      Buffer.from(stored, "hex")
    );
  }
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== PREFIX) return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0)) return false;
  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scryptCb(
      password,
      salt,
      expected.length,
      { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 },
      (err, hash) => (err ? reject(err) : resolve(hash))
    );
  }).catch(() => null);
  return actual ? safeEqual(actual, expected) : false;
}

/** Sync variant for tests and seed checks. */
export function verifyPasswordSync(
  password: string,
  stored: string | null | undefined
): boolean {
  if (!stored) return false;
  if (LEGACY_SHA256_RE.test(stored)) {
    return safeEqual(
      Buffer.from(legacySha256(password), "hex"),
      Buffer.from(stored, "hex")
    );
  }
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== PREFIX) return false;
  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  const actual = scryptSync(password, salt, expected.length, {
    N: Number(parts[1]),
    r: Number(parts[2]),
    p: Number(parts[3]),
  });
  return safeEqual(actual, expected);
}

/** True for legacy SHA-256 rows or scrypt rows with weaker parameters. */
export function needsRehash(stored: string | null | undefined): boolean {
  if (!stored) return false;
  if (LEGACY_SHA256_RE.test(stored)) return true;
  const parts = stored.split("$");
  return (
    parts[0] !== PREFIX ||
    Number(parts[1]) < N ||
    Number(parts[2]) < R ||
    Number(parts[3]) < P
  );
}

/**
 * One-way digest for single-use link tokens (invite / password reset).
 * The token is 32 random bytes, so a fast hash is enough; only the digest
 * is stored, and lookups compare digests.
 */
export function hashLinkToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A fresh link token: 32 random bytes, URL-safe. */
export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * A password hash nobody knows the password for: invited accounts hold one
 * until the person sets their own through the link.
 */
export function unusablePasswordHash(): string {
  return hashPassword(randomBytes(32).toString("base64url"));
}
