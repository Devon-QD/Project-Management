import { beforeEach, describe, expect, it } from "vitest";

import { fakeIdp } from "@/lib/auth/fake-idp.test-helper";
import {
  acceptedIssuers,
  authorizationUrl,
  clearOidcCaches,
  discover,
  exchangeCode,
  identityFromClaims,
  OidcError,
  oidcConfigProblems,
  oidcProviders,
  oidcRedirectUri,
  pkceChallenge,
  verifyIdToken,
} from "@/lib/auth/oidc";

const TENANT = "11111111-2222-3333-4444-555555555555";
const MS_ENV = {
  OIDC_MICROSOFT_TENANT_ID: TENANT,
  OIDC_MICROSOFT_CLIENT_ID: "app-1",
  OIDC_MICROSOFT_CLIENT_SECRET: "secret-1",
};
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const NOW = 1_800_000_000;

const claims = (extra: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  aud: "app-1",
  sub: "s-1",
  oid: "o-1",
  exp: NOW + 3600,
  iat: NOW - 10,
  nonce: "n-1",
  preferred_username: "Alex@Contoso.com",
  name: "Alex Doe",
  ...extra,
});

async function rejects(p: Promise<unknown>, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(OidcError);
  expect((err as OidcError).code).toBe(code);
}

describe("OpenID Connect sign-in (1.43)", () => {
  beforeEach(() => clearOidcCaches());

  it("offers Microsoft for one tenant only, and says what is missing", () => {
    expect(oidcProviders({})).toEqual([]);
    const [ms] = oidcProviders(MS_ENV);
    expect(ms).toMatchObject({ id: "microsoft", label: "Microsoft", issuer: ISSUER, clientId: "app-1" });
    expect(oidcProviders({ ...MS_ENV, OIDC_MICROSOFT_TENANT_ID: "common" })).toEqual([]);
    expect(oidcConfigProblems({ ...MS_ENV, OIDC_MICROSOFT_TENANT_ID: "organizations" })).toEqual([
      'Microsoft: the tenant must be your company\'s own, not "organizations".',
    ]);
    expect(oidcConfigProblems({ OIDC_GOOGLE_CLIENT_ID: "g" })).toEqual([
      "Google: OIDC_GOOGLE_CLIENT_SECRET is not set.",
      "Google: set OIDC_ALLOWED_DOMAINS, or only existing accounts can sign in.",
    ]);
    expect(oidcRedirectUri("https://pm.example.com", "microsoft")).toBe(
      "https://pm.example.com/api/auth/oidc/microsoft/callback"
    );
  });

  it("sends people to the provider with state, nonce and a PKCE challenge, and trades the code", async () => {
    const idp = await fakeIdp(ISSUER);
    const [p] = oidcProviders(MS_ENV);
    const d = await discover(p!, idp.fetch);
    const url = new URL(
      authorizationUrl(p!, d, { redirectUri: "https://pm.example.com/cb", state: "st", nonce: "nn", challenge: await pkceChallenge("v") })
    );
    expect(url.origin + url.pathname).toBe("https://idp.test/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: "code",
      client_id: "app-1",
      redirect_uri: "https://pm.example.com/cb",
      scope: "openid profile email",
      state: "st",
      nonce: "nn",
      code_challenge_method: "S256",
    });
    // RFC 7636 appendix B.
    expect(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");

    idp.willIssue("tok");
    expect(await exchangeCode(p!, d, { code: "c", redirectUri: "https://pm.example.com/cb", verifier: "v" }, idp.fetch)).toBe("tok");
    const sent = idp.calls.find((c) => c.url.endsWith("/token"))!.body!;
    expect(Object.fromEntries(sent)).toMatchObject({ grant_type: "authorization_code", code: "c", code_verifier: "v", client_secret: "secret-1" });
    await rejects(exchangeCode(p!, d, { code: "bad-code", redirectUri: "x", verifier: "v" }, idp.fetch), "token_invalid_grant");
  });

  it("accepts a good ID token and refuses forged, foreign, stale or replayed ones", async () => {
    const idp = await fakeIdp(ISSUER);
    const opts = { issuer: ISSUER, clientId: "app-1", nonce: "n-1", jwksUri: idp.discovery.jwks_uri, now: NOW };
    const ok = await verifyIdToken(await idp.token(claims()), opts, idp.fetch);
    expect(ok.oid).toBe("o-1");

    await rejects(verifyIdToken(await idp.token(claims(), { withKey: await idp.strangerKey() }), opts, idp.fetch), "id_token_signature");
    await rejects(verifyIdToken(await idp.token(claims(), { alg: "none" }), opts, idp.fetch), "id_token_alg");
    await rejects(verifyIdToken(await idp.token(claims({ aud: "other-app" })), opts, idp.fetch), "id_token_audience");
    await rejects(verifyIdToken(await idp.token(claims({ iss: "https://login.microsoftonline.com/other/v2.0" })), opts, idp.fetch), "id_token_issuer");
    await rejects(verifyIdToken(await idp.token(claims({ exp: NOW - 300 })), opts, idp.fetch), "id_token_expired");
    await rejects(verifyIdToken(await idp.token(claims({ nonce: "n-2" })), opts, idp.fetch), "id_token_nonce");
    await rejects(verifyIdToken(await idp.token(claims({ aud: ["app-1", "x"], azp: "x" })), opts, idp.fetch), "id_token_azp");
    await rejects(verifyIdToken("a.b", opts, idp.fetch), "id_token_malformed");
  });

  it("fetches the keys again when the provider rotates them", async () => {
    const idp = await fakeIdp(ISSUER);
    const opts = { issuer: ISSUER, clientId: "app-1", nonce: "n-1", jwksUri: idp.discovery.jwks_uri, now: NOW };
    await verifyIdToken(await idp.token(claims()), opts, idp.fetch);
    await idp.rotate("k2");
    const fresh = await verifyIdToken(await idp.token(claims({ sub: "s-2" })), opts, idp.fetch);
    expect(fresh.sub).toBe("s-2");
    expect(idp.calls.filter((c) => c.url.endsWith("/keys"))).toHaveLength(2);
  });

  it("Google: verified email only, and its bare issuer too", async () => {
    const idp = await fakeIdp("https://accounts.google.com");
    const [g] = oidcProviders({ OIDC_GOOGLE_CLIENT_ID: "g-1", OIDC_GOOGLE_CLIENT_SECRET: "gs" });
    const d = await discover(g!, idp.fetch);
    expect(acceptedIssuers(g!, d)).toEqual(["https://accounts.google.com", "accounts.google.com"]);
    const token = await idp.token({ ...claims(), iss: "accounts.google.com", aud: "g-1", email: "kim@contoso.com", email_verified: true });
    const c = await verifyIdToken(token, { issuer: acceptedIssuers(g!, d), clientId: "g-1", nonce: "n-1", jwksUri: d.jwks_uri, now: NOW }, idp.fetch);
    expect(identityFromClaims("google", c)).toMatchObject({ provider: "google", subject: "s-1", email: "kim@contoso.com" });
    expect(() => identityFromClaims("google", { ...c, email_verified: false })).toThrow("not verified");
  });

  it("reads who signed in: address, name, groups and multi-factor", () => {
    expect(identityFromClaims("microsoft", { ...claims(), groups: ["G1", 7], amr: ["pwd", "mfa"] })).toEqual({
      provider: "microsoft",
      subject: "o-1",
      email: "alex@contoso.com",
      name: "Alex Doe",
      groups: ["G1"],
      mfa: true,
    });
    expect(identityFromClaims("microsoft", { ...claims(), email: "a.doe@contoso.com", amr: ["pwd"] })).toMatchObject({
      email: "a.doe@contoso.com",
      mfa: false,
    });
    expect(() => identityFromClaims("microsoft", { ...claims(), preferred_username: "alex" })).toThrow("no email");
  });
});
