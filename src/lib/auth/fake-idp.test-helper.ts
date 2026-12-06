/**
 * A fake OpenID provider for tests (1.43): RSA keys, a discovery document,
 * a JWKS, and a token endpoint, all answered by a `fetch` stand-in.
 */
export type FakeIdp = Awaited<ReturnType<typeof fakeIdp>>;

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
const b64json = (v: unknown) => b64url(new TextEncoder().encode(JSON.stringify(v)));

async function rsaKey() {
  return crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
}

export async function fakeIdp(issuer: string) {
  const base = "https://idp.test";
  let keys = [{ kid: "k1", pair: await rsaKey() }];
  const jwks = async () => ({
    keys: await Promise.all(
      keys.map(async (k) => ({ ...(await crypto.subtle.exportKey("jwk", k.pair.publicKey)), kid: k.kid, use: "sig" }))
    ),
  });
  const calls: { url: string; body?: URLSearchParams }[] = [];
  let nextIdToken: string | (() => Promise<string>) = "";

  const idp = {
    issuer,
    discovery: {
      issuer,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      jwks_uri: `${base}/keys`,
    },
    calls,
    /** A signed ID token (or one signed by `withKey`, or with `alg`). */
    async token(claims: Record<string, unknown>, opts: { kid?: string; alg?: string; withKey?: CryptoKey } = {}) {
      const kid = opts.kid ?? keys[0]!.kid;
      const h = b64json({ alg: opts.alg ?? "RS256", kid, typ: "JWT" });
      const b = b64json(claims);
      const key = opts.withKey ?? keys.find((k) => k.kid === kid)?.pair.privateKey ?? keys[0]!.pair.privateKey;
      const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${h}.${b}`));
      return `${h}.${b}.${b64url(sig)}`;
    },
    /** A key the provider does not publish. */
    async strangerKey() {
      return (await rsaKey()).privateKey;
    },
    /** Publish a new key and stop publishing the old ones. */
    async rotate(kid: string) {
      keys = [{ kid, pair: await rsaKey() }];
    },
    /** What the token endpoint hands back next. */
    willIssue(token: string | (() => Promise<string>)) {
      nextIdToken = token;
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = init?.body instanceof URLSearchParams ? init.body : undefined;
      calls.push({ url, body });
      const json = (v: unknown, status = 200) =>
        new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
      if (url === `${issuer}/.well-known/openid-configuration`) return json(idp.discovery);
      if (url === `${base}/keys`) return json(await jwks());
      if (url === `${base}/token`) {
        if (body?.get("code") === "bad-code") return json({ error: "invalid_grant" }, 400);
        const t = typeof nextIdToken === "function" ? await nextIdToken() : nextIdToken;
        return json({ id_token: t, access_token: "at", token_type: "Bearer" });
      }
      return json({ error: "not_found" }, 404);
    }) as typeof fetch,
  };
  return idp;
}
