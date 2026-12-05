import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32 (A-Z2-7), no padding required. */
function decodeBase32(secret: string): Buffer {
  const cleaned = secret.replace(/[\s=-]/g, "").toUpperCase();
  let bits = "";
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

export function encodeBase32(buf: Buffer): string {
  let bits = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    out += BASE32_ALPHABET[Number.parseInt(bits.slice(i, i + 5), 2)]!;
  }
  return out;
}

/** 160-bit TOTP secret as unpadded base32 (32 characters). */
export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(randomBytes(byteLength));
}

export function formatTotpSecret(secret: string): string {
  const clean = secret.replace(/[\s=-]/g, "").toUpperCase();
  return clean.match(/.{1,4}/g)?.join(" ") ?? clean;
}

export function otpauthUri(opts: {
  secret: string;
  account: string;
  issuer?: string;
}): string {
  const issuer = opts.issuer?.trim() || "EdgeProjects";
  const secret = opts.secret.replace(/[\s=-]/g, "").toUpperCase();
  const label = encodeURIComponent(`${issuer}:${opts.account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function totpAt(secret: string, atMs = Date.now(), windowOffset = 0): string {
  const key = decodeBase32(secret);
  const step = Math.floor(atMs / 1000 / 30) + windowOffset;
  return hotp(key, step);
}

function hotp(secret: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac("sha1", secret).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

/** Verify a 6-digit TOTP against a base32 secret (30s step, ±1 window). */
export function verifyTotp(secret: string, code: string, window = 1): boolean {
  const trimmed = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(trimmed)) return false;
  const key = decodeBase32(secret);
  if (key.length === 0) return false;
  const step = Math.floor(Date.now() / 1000 / 30);
  const expected = Buffer.from(trimmed);
  for (let w = -window; w <= window; w++) {
    const candidate = Buffer.from(hotp(key, step + w));
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      return true;
    }
  }
  return false;
}

/**
 * Local-dev MFA bypass (`123456`) is only honoured when this env is set.
 * `npm run prod:restart` does not set it.
 */
export function isLocalMfaBypassEnabled() {
  const v = (process.env.PM_TU_LOCAL_MFA_BYPASS ?? "").toLowerCase();
  return v === "1" || v === "on" || v === "true";
}

export const LOCAL_MFA_FALLBACK_CODE = "123456";
