import { type NextRequest, NextResponse } from "next/server";

import { logAuthEvent } from "@/lib/audit/log";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/constants";
import {
  acceptedIssuers,
  discover,
  exchangeCode,
  identityFromClaims,
  OIDC_STATE_COOKIE,
  OIDC_STATE_PURPOSE,
  OidcError,
  type OidcState,
  oidcProvider,
  oidcRedirectUri,
  sameText,
  verifyIdToken,
} from "@/lib/auth/oidc";
import { authenticateOidcLogin } from "@/lib/auth/oidc-login";
import { loginErrorRedirect } from "@/lib/auth/oidc-redirect";
import { originFromRequest } from "@/lib/auth/request-url";
import { signSession, verifyValue } from "@/lib/auth/session";
import { extractClientIp, extractUserAgent } from "@/lib/request-context";

export const dynamic = "force-dynamic";

/**
 * The provider sends the browser back here with a code (1.43). Check the
 * attempt's signed cookie and state, trade the code for an ID token, check
 * the token, then sign the person in as with a password.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const origin = originFromRequest(request);
  const q = request.nextUrl.searchParams;
  const ip = extractClientIp(request.headers);
  const ua = extractUserAgent(request.headers);
  const st = await verifyValue<OidcState>(OIDC_STATE_PURPOSE, request.cookies.get(OIDC_STATE_COOKIE)?.value);
  const next = st?.next ?? "/";
  const fail = (message: string) => {
    const res = loginErrorRedirect(origin, message, next);
    res.cookies.set(OIDC_STATE_COOKIE, "", { path: "/api/auth/oidc", maxAge: 0 });
    return res;
  };

  const p = oidcProvider(provider);
  if (!p) return fail("That sign-in option is not set up here.");
  const providerError = q.get("error");
  if (providerError) {
    await logAuthEvent({ event_type: "login_failed", ip, user_agent: ua, failure_reason: `${p.id}_${providerError}`.slice(0, 80) });
    return fail(providerError === "access_denied" ? "Sign-in was cancelled." : `${p.label} did not sign you in. Try again.`);
  }
  const code = q.get("code");
  const state = q.get("state") ?? "";
  if (!st || st.p !== p.id || !code || !sameText(st.state, state)) {
    return fail("Sign-in took too long or was started in another tab. Try again.");
  }

  try {
    const d = await discover(p);
    const idToken = await exchangeCode(p, d, { code, redirectUri: oidcRedirectUri(origin, p.id), verifier: st.verifier });
    const claims = await verifyIdToken(idToken, {
      issuer: acceptedIssuers(p, d),
      clientId: p.clientId,
      nonce: st.nonce,
      jwksUri: d.jwks_uri,
    });
    const identity = identityFromClaims(p.id, claims);
    const result = await authenticateOidcLogin({ identity, remember: st.remember, ip, ua, next: st.next });
    if (!result.ok) return fail(result.error);
    const res = NextResponse.redirect(new URL(result.next, origin), 303);
    res.cookies.set(SESSION_COOKIE, await signSession(result.payload), sessionCookieOptions(result.payload.exp));
    res.cookies.set(OIDC_STATE_COOKIE, "", { path: "/api/auth/oidc", maxAge: 0 });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    if (!(err instanceof OidcError)) throw err;
    console.error(`[oidc] ${p.id} callback failed: ${err.code}`);
    await logAuthEvent({ event_type: "login_failed", ip, user_agent: ua, failure_reason: `${p.id}_${err.code}`.slice(0, 80) });
    return fail(err.message);
  }
}
