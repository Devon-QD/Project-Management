/**
 * Sign in with Microsoft 365 (Entra ID) or Google, by OpenID Connect (1.43).
 *
 * The authorization code flow with PKCE, a state and a nonce:
 *
 * 1. `/api/auth/oidc/<provider>/start` sends the browser to the provider
 *    with a random state, nonce and PKCE challenge. They are kept in a
 *    short-lived signed cookie (`OIDC_STATE_COOKIE`, ten minutes).
 * 2. The provider sends the browser back to `/api/auth/oidc/<provider>/callback`
 *    with a code. The state must match the cookie's. The code is exchanged
 *    for tokens at the provider's token endpoint (with the client secret and
 *    the PKCE verifier), and the ID token is checked here: RS256 signature
 *    against the provider's published keys, issuer, audience, expiry and
 *    nonce.
 * 3. `oidc-login.ts` matches the person to an account by email and starts
 *    an ordinary session.
 *
 * Configuration is per install, from the environment:
 *
 * - `OIDC_MICROSOFT_TENANT_ID`, `OIDC_MICROSOFT_CLIENT_ID`,
 *   `OIDC_MICROSOFT_CLIENT_SECRET`: one Entra tenant (its ID or domain;
 *   "common", "organizations" and "consumers" are refused, so only that
 *   company's accounts can sign in).
 * - `OIDC_GOOGLE_CLIENT_ID`, `OIDC_GOOGLE_CLIENT_SECRET`, with
 *   `OIDC_ALLOWED_DOMAINS` (Google accounts are anyone's otherwise).
 * - The rest is in `oidc-login.ts`.
 *
 * No library: WebCrypto verifies the signature. Pure apart from `fetch`,
 * which callers may replace (tests).
 */

export type OidcProviderId = "microsoft" | "google";

export type OidcProvider = {
  id: OidcProviderId;
  /** For the button: "Sign in with Microsoft". */
  label: string;
  /** Where discovery starts (`/.well-known/openid-configuration` under it). */
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
};

export type OidcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};

/** What the ID token says about the person. */
export type OidcIdentity = {
  provider: OidcProviderId;
  /** The provider's id for the person (`oid` for Microsoft, else `sub`). */
  subject: string;
  email: string;
  name: string;
  /** Entra group object ids (when the app registration sends them). */
  groups: string[];
  /** The provider did multi-factor sign-in (`amr` has "mfa"). */
  mfa: boolean;
};

export class OidcError extends Error {
  constructor(
    /** For the audit log. */
    readonly code: string,
    /** For the person signing in. */
    message: string
  ) {
    super(message);
    this.name = "OidcError";
  }
}

export const OIDC_STATE_COOKIE = "pm_oidc";
/** What the state cookie is signed for (`signValue`). */
export const OIDC_STATE_PURPOSE = "oidc-state";
export const OIDC_STATE_TTL_SECONDS = 600;

/** The sign-in state kept in the browser between start and callback. */
export type OidcState = {
  p: OidcProviderId;
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  remember: boolean;
  exp: number;
};

type Env = Record<string, string | undefined>;
type Fetch = typeof fetch;

const MULTI_TENANT = new Set(["common", "organizations", "consumers"]);
const TENANT_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;

/** The providers this install has keys for, in button order. */
export function oidcProviders(env: Env = process.env): OidcProvider[] {
  const out: OidcProvider[] = [];
  const tenant = env.OIDC_MICROSOFT_TENANT_ID?.trim() ?? "";
  const msId = env.OIDC_MICROSOFT_CLIENT_ID?.trim();
  const msSecret = env.OIDC_MICROSOFT_CLIENT_SECRET?.trim();
  if (msId && msSecret && tenant && !MULTI_TENANT.has(tenant.toLowerCase()) && TENANT_RE.test(tenant)) {
    out.push({
      id: "microsoft",
      label: "Microsoft",
      issuer: `https://login.microsoftonline.com/${tenant}/v2.0`,
      clientId: msId,
      clientSecret: msSecret,
      scopes: "openid profile email",
    });
  }
  const gId = env.OIDC_GOOGLE_CLIENT_ID?.trim();
  const gSecret = env.OIDC_GOOGLE_CLIENT_SECRET?.trim();
  if (gId && gSecret) {
    out.push({
      id: "google",
      label: "Google",
      issuer: "https://accounts.google.com",
      clientId: gId,
      clientSecret: gSecret,
      scopes: "openid profile email",
    });
  }
  return out;
}

/** Why a provider the install mentions is not offered (for the admin page). */
export function oidcConfigProblems(env: Env = process.env): string[] {
  const out: string[] = [];
  const tenant = env.OIDC_MICROSOFT_TENANT_ID?.trim() ?? "";
  const anyMs = Boolean(tenant || env.OIDC_MICROSOFT_CLIENT_ID?.trim() || env.OIDC_MICROSOFT_CLIENT_SECRET?.trim());
  if (anyMs) {
    if (!env.OIDC_MICROSOFT_CLIENT_ID?.trim()) out.push("Microsoft: OIDC_MICROSOFT_CLIENT_ID is not set.");
    if (!env.OIDC_MICROSOFT_CLIENT_SECRET?.trim()) out.push("Microsoft: OIDC_MICROSOFT_CLIENT_SECRET is not set.");
    if (!tenant) out.push("Microsoft: OIDC_MICROSOFT_TENANT_ID is not set.");
    else if (MULTI_TENANT.has(tenant.toLowerCase())) {
      out.push(`Microsoft: the tenant must be your company's own, not "${tenant}".`);
    } else if (!TENANT_RE.test(tenant)) out.push("Microsoft: OIDC_MICROSOFT_TENANT_ID is not a tenant ID or domain.");
  }
  const anyG = Boolean(env.OIDC_GOOGLE_CLIENT_ID?.trim() || env.OIDC_GOOGLE_CLIENT_SECRET?.trim());
  if (anyG) {
    if (!env.OIDC_GOOGLE_CLIENT_ID?.trim()) out.push("Google: OIDC_GOOGLE_CLIENT_ID is not set.");
    if (!env.OIDC_GOOGLE_CLIENT_SECRET?.trim()) out.push("Google: OIDC_GOOGLE_CLIENT_SECRET is not set.");
    if (!env.OIDC_ALLOWED_DOMAINS?.trim()) out.push("Google: set OIDC_ALLOWED_DOMAINS, or only existing accounts can sign in.");
  }
  return out;
}

export function oidcProvider(id: string, env: Env = process.env): OidcProvider | null {
  return oidcProviders(env).find((p) => p.id === id) ?? null;
}

/** Issuers an ID token from this provider may name (Google also uses its bare host). */
export function acceptedIssuers(p: OidcProvider, d: OidcDiscovery): string[] {
  return p.id === "google" ? [d.issuer, "accounts.google.com"] : [d.issuer];
}

/** Where the provider sends people back to (register this with the provider). */
export function oidcRedirectUri(origin: string | URL, provider: OidcProviderId): string {
  return new URL(`/api/auth/oidc/${provider}/callback`, origin).toString();
}

// ------------------------------------------------------------------ bytes

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromB64url(input: string): Uint8Array<ArrayBuffer> {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const bin = atob(input.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Random URL-safe text (state, nonce, PKCE verifier). */
export function randomToken(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return b64url(b);
}

/** PKCE S256 challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

/** Same text, compared without stopping early. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// -------------------------------------------------------------- discovery

const HOUR_MS = 60 * 60 * 1000;
const discoveryCache = new Map<string, { at: number; value: OidcDiscovery }>();
const jwksCache = new Map<string, { at: number; keys: JsonWebKey[] }>();

/** Forget cached discovery and keys (tests). */
export function clearOidcCaches() {
  discoveryCache.clear();
  jwksCache.clear();
}

function httpsUrl(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

async function getJson(url: string, fetchImpl: Fetch, what: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new OidcError(`${what}_unreachable`, "The sign-in service could not be reached. Try again in a minute.");
  }
  if (!res.ok) throw new OidcError(`${what}_http_${res.status}`, "The sign-in service did not answer properly. Try again in a minute.");
  return (await res.json()) as Record<string, unknown>;
}

/** The provider's endpoints, cached for an hour. */
export async function discover(p: OidcProvider, fetchImpl: Fetch = fetch): Promise<OidcDiscovery> {
  const hit = discoveryCache.get(p.issuer);
  if (hit && Date.now() - hit.at < HOUR_MS) return hit.value;
  const doc = await getJson(`${p.issuer}/.well-known/openid-configuration`, fetchImpl, "discovery");
  const value = {
    issuer: doc.issuer,
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    jwks_uri: doc.jwks_uri,
  };
  if (!Object.values(value).every(httpsUrl)) {
    throw new OidcError("discovery_invalid", "The sign-in service's settings are not usable.");
  }
  const out = value as OidcDiscovery;
  discoveryCache.set(p.issuer, { at: Date.now(), value: out });
  return out;
}

async function signingKeys(jwksUri: string, fetchImpl: Fetch, fresh: boolean): Promise<JsonWebKey[]> {
  const hit = jwksCache.get(jwksUri);
  if (!fresh && hit && Date.now() - hit.at < HOUR_MS) return hit.keys;
  const doc = await getJson(jwksUri, fetchImpl, "jwks");
  const keys = Array.isArray(doc.keys) ? (doc.keys as JsonWebKey[]) : [];
  jwksCache.set(jwksUri, { at: Date.now(), keys });
  return keys;
}

// ------------------------------------------------------------- the flow

/** The provider's sign-in page for this attempt. */
export function authorizationUrl(
  p: OidcProvider,
  d: OidcDiscovery,
  opts: { redirectUri: string; state: string; nonce: string; challenge: string }
): string {
  const url = new URL(d.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("scope", p.scopes);
  url.searchParams.set("state", opts.state);
  url.searchParams.set("nonce", opts.nonce);
  url.searchParams.set("code_challenge", opts.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

/** Trade the code for tokens; returns the ID token. */
export async function exchangeCode(
  p: OidcProvider,
  d: OidcDiscovery,
  opts: { code: string; redirectUri: string; verifier: string },
  fetchImpl: Fetch = fetch
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: opts.code,
    redirect_uri: opts.redirectUri,
    client_id: p.clientId,
    client_secret: p.clientSecret,
    code_verifier: opts.verifier,
  });
  let res: Response;
  try {
    res = await fetchImpl(d.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
      cache: "no-store",
    });
  } catch {
    throw new OidcError("token_unreachable", "The sign-in service could not be reached. Try again in a minute.");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.id_token !== "string") {
    const code = typeof json.error === "string" ? json.error : `http_${res.status}`;
    throw new OidcError(`token_${code}`, "Sign-in did not finish. Try again.");
  }
  return json.id_token;
}

type Claims = Record<string, unknown>;

/**
 * Check an ID token: RS256 signature against the provider's keys, then
 * issuer, audience, authorized party, expiry, issue time and nonce.
 */
export async function verifyIdToken(
  token: string,
  opts: {
    /** The issuer the provider's discovery names (Google also uses the bare host). */
    issuer: string | readonly string[];
    clientId: string;
    nonce: string;
    jwksUri: string;
    /** Seconds since 1970 (tests). */
    now?: number;
  },
  fetchImpl: Fetch = fetch
): Promise<Claims> {
  const bad = (code: string) => new OidcError(`id_token_${code}`, "Sign-in could not be checked. Try again.");
  const parts = token.split(".");
  if (parts.length !== 3) throw bad("malformed");
  const [h, b, s] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let claims: Claims;
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64url(h)));
    claims = JSON.parse(new TextDecoder().decode(fromB64url(b)));
  } catch {
    throw bad("malformed");
  }
  if (header.alg !== "RS256") throw bad("alg");
  let keys = await signingKeys(opts.jwksUri, fetchImpl, false);
  let jwk = keys.find((k) => (k as { kid?: string }).kid === header.kid && k.kty === "RSA");
  if (!jwk) {
    // Keys rotate: look once more.
    keys = await signingKeys(opts.jwksUri, fetchImpl, true);
    jwk = keys.find((k) => (k as { kid?: string }).kid === header.kid && k.kty === "RSA");
  }
  if (!jwk?.n || !jwk.e) throw bad("key");
  let ok = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(s), new TextEncoder().encode(`${h}.${b}`));
  } catch {
    ok = false;
  }
  if (!ok) throw bad("signature");

  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const skew = 120;
  const issuers: readonly string[] = typeof opts.issuer === "string" ? [opts.issuer] : opts.issuer;
  if (typeof claims.iss !== "string" || !issuers.includes(claims.iss)) throw bad("issuer");
  const aud = claims.aud;
  const auds = Array.isArray(aud) ? aud : [aud];
  if (!auds.includes(opts.clientId)) throw bad("audience");
  if (auds.length > 1 && claims.azp !== opts.clientId) throw bad("azp");
  if (typeof claims.exp !== "number" || claims.exp + skew < now) throw bad("expired");
  if (typeof claims.iat === "number" && claims.iat - skew > now) throw bad("iat");
  if (typeof claims.nonce !== "string" || !sameText(claims.nonce, opts.nonce)) throw bad("nonce");
  return claims;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The person the ID token names. Google's email must be verified. */
export function identityFromClaims(provider: OidcProviderId, claims: Claims): OidcIdentity {
  const subject = provider === "microsoft" ? str(claims.oid) || str(claims.sub) : str(claims.sub);
  let email = "";
  if (provider === "google") {
    if (claims.email_verified !== true && claims.email_verified !== "true") {
      throw new OidcError("email_unverified", "Your Google account's email is not verified.");
    }
    email = str(claims.email);
  } else {
    // A single tenant's own accounts: their sign-in name is their address.
    email = str(claims.email) || str(claims.preferred_username) || str(claims.upn);
  }
  email = email.toLowerCase();
  if (!subject || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new OidcError("no_email", "Your account has no email address this app can use.");
  }
  const groups = Array.isArray(claims.groups) ? claims.groups.filter((g): g is string => typeof g === "string") : [];
  const amr = Array.isArray(claims.amr) ? claims.amr : [];
  return {
    provider,
    subject,
    email,
    name: str(claims.name) || [str(claims.given_name), str(claims.family_name)].filter(Boolean).join(" ") || email.split("@")[0]!,
    groups,
    mfa: amr.includes("mfa"),
  };
}
