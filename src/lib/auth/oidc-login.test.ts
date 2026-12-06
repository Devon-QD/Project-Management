import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return { ...actual, flushPersistence: async () => undefined, reloadSqlCollections: async () => undefined };
});

import { GET as callback } from "@/app/api/auth/oidc/[provider]/callback/route";
import { GET as start } from "@/app/api/auth/oidc/[provider]/start/route";
import { fakeIdp, type FakeIdp } from "@/lib/auth/fake-idp.test-helper";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { authenticateLocalLogin } from "@/lib/auth/local-login";
import { getLocalUser, saveLocalUser } from "@/lib/auth/local-users";
import { clearOidcCaches, OIDC_STATE_COOKIE, pkceChallenge } from "@/lib/auth/oidc";
import { groupRoleMap, rolesForGroups } from "@/lib/auth/oidc-login";
import { verifySession } from "@/lib/auth/session";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { updateOrgSettings } from "@/lib/org/settings-store";

const TENANT = "11111111-2222-3333-4444-555555555555";
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const SITE = "https://pm.example.com";
const PM_GROUP = "aaaaaaaa-0000-0000-0000-000000000001";
const VIEW_GROUP = "aaaaaaaa-0000-0000-0000-000000000002";

const ENV: Record<string, string> = {
  PM_TU_PUBLIC_URL: SITE,
  OIDC_MICROSOFT_TENANT_ID: TENANT,
  OIDC_MICROSOFT_CLIENT_ID: "app-1",
  OIDC_MICROSOFT_CLIENT_SECRET: "secret-1",
};

let idp: FakeIdp;
const params = (provider = "microsoft") => ({ params: Promise.resolve({ provider }) });

function setEnv(extra: Record<string, string> = {}) {
  for (const k of Object.keys(process.env)) if (k.startsWith("OIDC_")) delete process.env[k];
  Object.assign(process.env, ENV, extra);
}

/** Click "Sign in with Microsoft", sign in at the provider as `who`, come back. */
async function signIn(who: Record<string, unknown>, opts: { next?: string; tamperState?: boolean } = {}) {
  const res = await start(new NextRequest(`${SITE}/api/auth/oidc/microsoft/start${opts.next ? `?next=${encodeURIComponent(opts.next)}` : ""}`), params());
  expect(res.status).toBe(303);
  const to = new URL(res.headers.get("location")!);
  expect(to.origin + to.pathname).toBe("https://idp.test/authorize");
  expect(to.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/oidc/microsoft/callback`);
  const cookie = res.cookies.get(OIDC_STATE_COOKIE)!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/api/auth/oidc" });
  const nonce = to.searchParams.get("nonce")!;
  const now = Math.floor(Date.now() / 1000);
  idp.willIssue(() => idp.token({ iss: ISSUER, aud: "app-1", sub: "s", oid: "o", exp: now + 3600, iat: now, nonce, ...who }));
  const state = opts.tamperState ? "forged" : to.searchParams.get("state")!;
  const back = new NextRequest(`${SITE}/api/auth/oidc/microsoft/callback?code=c-1&state=${state}`, {
    headers: { cookie: `${OIDC_STATE_COOKIE}=${cookie.value}` },
  });
  const done = await callback(back, params());
  expect(done.status).toBe(303);
  const location = new URL(done.headers.get("location")!);
  const session = done.cookies.get(SESSION_COOKIE)?.value;
  return {
    location,
    error: location.pathname === "/login" ? location.searchParams.get("error") : null,
    session: session ? await verifySession(session) : null,
    challenge: to.searchParams.get("code_challenge"),
  };
}

describe("sign in with Microsoft (1.43)", () => {
  beforeEach(async () => {
    clearOidcCaches();
    idp = await fakeIdp(ISSUER);
    vi.stubGlobal("fetch", idp.fetch);
    setEnv();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of Object.keys(process.env)) if (k.startsWith("OIDC_")) delete process.env[k];
    delete process.env.PM_TU_PUBLIC_URL;
    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: false });
  });

  it("signs an existing person in by their address and goes where they were going", async () => {
    const r = await signIn({ preferred_username: "PM@pm-tu.local", name: "Pat" }, { next: "/projects/abc/schedule" });
    expect(r.error).toBeNull();
    expect(r.location.toString()).toBe(`${SITE}/projects/abc/schedule`);
    expect(r.session).toMatchObject({ email: "pm@pm-tu.local", role_name: "Project Manager", mfa_ok: true, pwd_change: false });
    // The token request carried the verifier for the challenge the browser was sent with.
    const verifier = idp.calls.find((c) => c.url.endsWith("/token"))!.body!.get("code_verifier")!;
    expect(await pkceChallenge(verifier)).toBe(r.challenge);
  });

  it("refuses a forged state, someone unknown, a deactivated account and another domain", async () => {
    expect((await signIn({ preferred_username: "pm@pm-tu.local" }, { tamperState: true })).error).toMatch(/took too long/);
    expect((await signIn({ preferred_username: "nobody@contoso.com" })).error).toBe(
      "There is no account for nobody@contoso.com here yet. Ask an administrator to add you."
    );
    const viewer = getLocalUser("viewer@pm-tu.local")!;
    saveLocalUser({ ...viewer, status: "deactivated" });
    try {
      expect((await signIn({ preferred_username: "viewer@pm-tu.local" })).error).toBe("This account is deactivated.");
    } finally {
      saveLocalUser({ ...viewer, status: "active" });
    }
    setEnv({ OIDC_ALLOWED_DOMAINS: "contoso.com" });
    expect((await signIn({ preferred_username: "pm@pm-tu.local" })).error).toMatch(/can't sign in here/);
  });

  it("creates a new person from their groups, and groups keep roles in step", async () => {
    setEnv({
      OIDC_AUTO_CREATE: "1",
      OIDC_GROUP_ROLES: `${PM_GROUP}=Project Manager; ${VIEW_GROUP}=Viewer`,
    });
    expect(groupRoleMap().get(PM_GROUP)).toEqual(["Project Manager"]);
    expect(rolesForGroups([VIEW_GROUP.toUpperCase(), "unmapped"])).toEqual(["Viewer"]);

    const first = await signIn({ preferred_username: "new.pm@contoso.com", name: "New PM", groups: [PM_GROUP] });
    expect(first.error).toBeNull();
    expect(first.session).toMatchObject({ email: "new.pm@contoso.com", full_name: "New PM", role_names: ["Project Manager"] });
    expect(getLocalUser("new.pm@contoso.com")).toMatchObject({ status: "active", must_change_password: false });

    // Moved to the viewers' group in Entra: the next sign-in follows.
    const later = await signIn({ preferred_username: "new.pm@contoso.com", groups: [VIEW_GROUP] });
    expect(later.session).toMatchObject({ role_name: "Viewer", role_names: ["Viewer"] });
    expect(getLocalUser("new.pm@contoso.com")!.role_names).toEqual(["Viewer"]);

    // No mapped group and no default role: no account is made.
    expect((await signIn({ preferred_username: "temp@contoso.com", groups: [] })).error).toMatch(/no account/);
    setEnv({ OIDC_AUTO_CREATE: "1", OIDC_DEFAULT_ROLE: "Viewer" });
    expect((await signIn({ preferred_username: "temp@contoso.com" })).session).toMatchObject({ role_names: ["Viewer"] });
  });

  it("only members of mapped groups, when the install says so", async () => {
    setEnv({ OIDC_GROUP_ROLES: `${PM_GROUP}=Project Manager`, OIDC_REQUIRE_GROUP: "1" });
    expect((await signIn({ preferred_username: "site@pm-tu.local", groups: [] })).error).toMatch(/not in a group/);
    expect((await signIn({ preferred_username: "site@pm-tu.local", groups: [PM_GROUP] })).session).toMatchObject({
      role_names: ["Project Manager"],
    });
  });

  it("two-factor: asked for here unless Microsoft already did it", async () => {
    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: true });
    const pwd = await signIn({ preferred_username: "admin@pm-tu.local", amr: ["pwd"] });
    expect(pwd.location.pathname).toBe("/login/mfa");
    expect(pwd.session).toMatchObject({ mfa_required: true, mfa_ok: false });
    const mfa = await signIn({ preferred_username: "admin@pm-tu.local", amr: ["pwd", "mfa"] });
    expect(mfa.session).toMatchObject({ mfa_required: false, mfa_ok: true });
  });

  it("passwords for administrators only, once Microsoft sign-in is on", async () => {
    setEnv({ OIDC_PASSWORD_LOGIN: "admins" });
    const login = (email: string) =>
      authenticateLocalLogin({ email, password: "Password123!", remember: false, ip: "203.0.113.9", ua: "vitest" });
    const pm = await login("pm@pm-tu.local");
    expect(pm).toEqual({ ok: false, error: "Sign in with Microsoft instead: this organisation does not use passwords here." });
    expect((await login("admin@pm-tu.local")).ok).toBe(true);
    setEnv({ OIDC_PASSWORD_LOGIN: "admins", OIDC_MICROSOFT_CLIENT_ID: "" });
    expect((await login("pm@pm-tu.local")).ok).toBe(true);
  });

  it("says so when the provider is not set up or sign-in was cancelled", async () => {
    const res = await start(new NextRequest(`${SITE}/api/auth/oidc/google/start`), params("google"));
    expect(new URL(res.headers.get("location")!).searchParams.get("error")).toBe("That sign-in option is not set up here.");
    const cancelled = await callback(
      new NextRequest(`${SITE}/api/auth/oidc/microsoft/callback?error=access_denied&state=x`),
      params()
    );
    expect(new URL(cancelled.headers.get("location")!).searchParams.get("error")).toBe("Sign-in was cancelled.");
  });
});
