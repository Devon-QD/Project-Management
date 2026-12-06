import { SESSION_COOKIE } from "@/lib/auth/constants";

export type SessionPayload = {
  sub: string;
  email: string;
  full_name: string;
  org_id: string;
  /** Primary role (Admin preferred when multi-role). */
  role_id: string;
  role_name: string;
  /** All org roles; OR'd for permission grants. Legacy cookies may omit. */
  role_ids?: string[];
  role_names?: string[];
  status: string;
  mfa_required: boolean;
  mfa_ok: boolean;
  /** Admin-issued or default password: only /account/password is reachable. */
  pwd_change?: boolean;
  sid: string;
  iat: number;
  exp: number;
};

function secret() {
  const fromEnv = process.env.AUTH_SECRET?.trim();
  if (fromEnv) return fromEnv;
  // Production / Docker Postgres refuse the in-source HMAC fallback.
  if (process.env.PM_TU_REQUIRE_PG === "1") {
    throw new Error("AUTH_SECRET is required (set it in Portainer stack env)");
  }
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? "pm-tu-dev-secret-change-me"
  );
}

function b64urlFromBytes(bytes: ArrayBuffer | Uint8Array) {
  const bin = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(bin).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function b64urlFromString(input: string) {
  return btoa(input).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromB64url(input: string) {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const str = atob(b64);
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
  return bytes;
}

async function hmacKey() {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSession(payload: SessionPayload): Promise<string> {
  const body = b64urlFromString(JSON.stringify(payload));
  const key = await hmacKey();
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body)
  );
  return `${body}.${b64urlFromBytes(sig)}`;
}

export async function verifySession(
  token: string | undefined | null
): Promise<SessionPayload | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const key = await hmacKey();
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      fromB64url(sig),
      new TextEncoder().encode(body)
    );
    if (!ok) return null;
    const json = new TextDecoder().decode(fromB64url(body));
    const payload = JSON.parse(json) as SessionPayload;
    if (payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Sign a small JSON value for one `purpose` (1.43: the sign-in state cookie
 * for Microsoft and Google). The purpose is part of what is signed, so a
 * value signed for one use never verifies as a session or for another use.
 */
export async function signValue(purpose: string, value: { exp: number }): Promise<string> {
  const body = b64urlFromString(JSON.stringify(value));
  const key = await hmacKey();
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${purpose}.${body}`));
  return `${body}.${b64urlFromBytes(sig)}`;
}

/** A value `signValue` signed for `purpose`, unless it is forged or expired. */
export async function verifyValue<T extends { exp: number }>(
  purpose: string,
  token: string | undefined | null
): Promise<T | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const key = await hmacKey();
    const ok = await crypto.subtle.verify("HMAC", key, fromB64url(sig), new TextEncoder().encode(`${purpose}.${body}`));
    if (!ok) return null;
    const value = JSON.parse(new TextDecoder().decode(fromB64url(body))) as T;
    if (!(typeof value?.exp === "number") || value.exp * 1000 < Date.now()) return null;
    return value;
  } catch {
    return null;
  }
}

export function newSessionId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export { SESSION_COOKIE };
