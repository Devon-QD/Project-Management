import { type NextRequest, NextResponse } from "next/server";

import { sessionCookieSecure } from "@/lib/auth/constants";
import {
  authorizationUrl,
  discover,
  OIDC_STATE_COOKIE,
  OIDC_STATE_PURPOSE,
  OIDC_STATE_TTL_SECONDS,
  OidcError,
  type OidcState,
  oidcProvider,
  oidcRedirectUri,
  pkceChallenge,
  randomToken,
} from "@/lib/auth/oidc";
import { loginErrorRedirect } from "@/lib/auth/oidc-redirect";
import { originFromRequest, safeNextPath } from "@/lib/auth/request-url";
import { signValue } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * "Sign in with Microsoft / Google" (1.43): send the browser to the
 * provider, with a signed, short-lived cookie holding this attempt's state,
 * nonce and PKCE verifier for the callback to check.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const origin = originFromRequest(request);
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));
  const p = oidcProvider(provider);
  if (!p) return loginErrorRedirect(origin, "That sign-in option is not set up here.", next);
  try {
    const d = await discover(p);
    const verifier = randomToken(48);
    const state: OidcState = {
      p: p.id,
      state: randomToken(),
      nonce: randomToken(),
      verifier,
      next,
      remember: request.nextUrl.searchParams.get("remember") === "1",
      exp: Math.floor(Date.now() / 1000) + OIDC_STATE_TTL_SECONDS,
    };
    const url = authorizationUrl(p, d, {
      redirectUri: oidcRedirectUri(origin, p.id),
      state: state.state,
      nonce: state.nonce,
      challenge: await pkceChallenge(verifier),
    });
    const res = NextResponse.redirect(url, 303);
    res.cookies.set(OIDC_STATE_COOKIE, await signValue(OIDC_STATE_PURPOSE, state), {
      httpOnly: true,
      // Lax: the provider sends the browser back with a top-level GET.
      sameSite: "lax",
      secure: sessionCookieSecure(),
      path: "/api/auth/oidc",
      maxAge: OIDC_STATE_TTL_SECONDS,
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    const message = err instanceof OidcError ? err.message : "Sign-in could not start. Try again.";
    console.error(`[oidc] ${p.id} start failed`, err instanceof OidcError ? err.code : err);
    return loginErrorRedirect(origin, message, next);
  }
}
