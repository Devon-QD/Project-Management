import { createHash } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import {
  ACCOUNT_LINK_TTL_MS,
  _accountLinksForTests,
  acceptAccountLink,
  checkAccountLink,
  issueAccountLink,
} from "@/lib/auth/account-links";
import {
  DEFAULT_LOCAL_PASSWORD,
  listLocalUsers,
  verifyPasswordSync,
} from "@/lib/auth/local-users";
import { inviteUser } from "@/modules/users/store";

const PW = "Chosen-Pass-2026!";
const prevUrl = process.env.PM_TU_PUBLIC_URL;

afterEach(() => {
  if (prevUrl === undefined) delete process.env.PM_TU_PUBLIC_URL;
  else process.env.PM_TU_PUBLIC_URL = prevUrl;
});

function invite() {
  const email = `link-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const user = inviteUser({ email, full_name: "Ivy Invitee", role_name: "Site Staff" });
  if ("error" in user) throw new Error(user.error);
  return user;
}

describe("single-use account links", () => {
  it("an invited account has no shared default password", () => {
    const user = invite();
    expect(verifyPasswordSync(DEFAULT_LOCAL_PASSWORD, user.password_hash)).toBe(false);
    expect(user.must_change_password).toBe(false);
  });

  it("an invite link works once, then never again", async () => {
    const user = invite();
    const t0 = Date.parse("2026-12-05T12:00:00Z");
    const { token, link } = issueAccountLink({ user, purpose: "invite", now: t0 });

    expect(checkAccountLink(token, t0 + 1000).ok).toBe(true);
    const first = await acceptAccountLink({
      token,
      password: PW,
      confirmPassword: PW,
      now: t0 + 60_000,
    });
    expect(first.ok).toBe(true);
    const saved = listLocalUsers().find((u) => u.id === user.id)!;
    expect(verifyPasswordSync(PW, saved.password_hash)).toBe(true);
    expect(link.used_at).toBe(new Date(t0 + 60_000).toISOString());

    const again = await acceptAccountLink({
      token,
      password: "Another-Pass-2026!",
      confirmPassword: "Another-Pass-2026!",
      now: t0 + 120_000,
    });
    expect(again).toMatchObject({ ok: false, reason: "used" });
    expect(verifyPasswordSync(PW, saved.password_hash)).toBe(true);
  });

  it("an unused link expires after 72 hours", async () => {
    const user = invite();
    const t0 = Date.parse("2026-12-05T12:00:00Z");
    const { token } = issueAccountLink({ user, purpose: "invite", now: t0 });
    expect(checkAccountLink(token, t0 + ACCOUNT_LINK_TTL_MS - 1000).ok).toBe(true);
    const late = await acceptAccountLink({
      token,
      password: PW,
      confirmPassword: PW,
      now: t0 + ACCOUNT_LINK_TTL_MS + 1,
    });
    expect(late).toMatchObject({ ok: false, reason: "expired" });
    const saved = listLocalUsers().find((u) => u.id === user.id)!;
    expect(verifyPasswordSync(PW, saved.password_hash)).toBe(false);
  });

  it("stores only a hash of the token, and the link uses the public URL", () => {
    process.env.PM_TU_PUBLIC_URL = "https://acme.example.com/";
    const user = invite();
    const { token, link, url } = issueAccountLink({ user, purpose: "invite" });
    expect(link.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(_accountLinksForTests())).not.toContain(token);
    expect(url).toBe(`https://acme.example.com/set-password?token=${token}`);
  });

  it("a new link replaces the old one", () => {
    const user = invite();
    const first = issueAccountLink({ user, purpose: "invite" });
    const second = issueAccountLink({ user, purpose: "reset" });
    expect(checkAccountLink(first.token)).toEqual({ ok: false, reason: "invalid" });
    expect(checkAccountLink(second.token).ok).toBe(true);
  });

  it("a weak or mismatched password does not use up the link", async () => {
    const user = invite();
    const { token } = issueAccountLink({ user, purpose: "invite" });
    expect(
      await acceptAccountLink({ token, password: "short", confirmPassword: "short" })
    ).toMatchObject({ ok: false });
    expect(
      await acceptAccountLink({
        token,
        password: DEFAULT_LOCAL_PASSWORD,
        confirmPassword: DEFAULT_LOCAL_PASSWORD,
      })
    ).toMatchObject({ ok: false });
    expect(
      await acceptAccountLink({ token, password: PW, confirmPassword: `${PW}x` })
    ).toMatchObject({ ok: false });
    expect(checkAccountLink(token).ok).toBe(true);
    expect(
      await acceptAccountLink({ token, password: PW, confirmPassword: PW })
    ).toMatchObject({ ok: true, purpose: "invite" });
  });

  it("rejects junk and unknown tokens", () => {
    expect(checkAccountLink("")).toEqual({ ok: false, reason: "invalid" });
    expect(checkAccountLink(undefined)).toEqual({ ok: false, reason: "invalid" });
    expect(checkAccountLink("x".repeat(300))).toEqual({ ok: false, reason: "invalid" });
    expect(checkAccountLink("not-a-real-token")).toEqual({ ok: false, reason: "invalid" });
  });
});
