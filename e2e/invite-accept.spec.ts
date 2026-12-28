/**
 * Safe on the internet (1.26.0): invite, accept, sign in.
 * - An Admin invites someone from Settings → Users (no password, no shared
 *   default): the invite email in the outbox carries a single-use link.
 * - The invitee opens the link, chooses a password, and signs in with it.
 * - The same link then refuses ("already been used").
 * - A reset link from the Admin sets a new password; the old one stops working.
 *
 * Reads the outbox from /api/dev/outbox (development server only) with the
 * data-dir token at .data-dev/backup.token (the dev server's PM_TU_DATA_DIR).
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3012 DOCKER_NETWORK=host scripts/e2e-docker.sh e2e/invite-accept.spec.ts
 */
import fs from "node:fs";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const ADMIN = {
  email: process.env.E2E_EMAIL ?? "admin@pm-tu.local",
  password: process.env.E2E_PASSWORD ?? "Password123!",
};
const DATA_DIR = path.resolve(".data-dev");

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Newest outbox message to `to` whose text holds a set-password link. */
async function linkFromOutbox(request: APIRequestContext, to: string, template: string) {
  let link = "";
  await expect(async () => {
    const token = fs.readFileSync(path.join(DATA_DIR, "backup.token"), "utf8");
    const res = await request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}`, {
      headers: { "x-backup-token": token },
    });
    expect(res.status()).toBe(200);
    const { messages } = (await res.json()) as {
      messages: { template_key: string | null; text_body: string; status: string }[];
    };
    const message = messages.find((m) => m.template_key === template);
    expect(message, `no ${template} email to ${to}`).toBeTruthy();
    // Sent straight away (no Inngest on a dev server), not left queued.
    expect(message!.status).toBe("sent");
    const match = message!.text_body.match(/https?:\/\/\S+\/set-password\?token=[A-Za-z0-9_-]+/);
    expect(match, message!.text_body).toBeTruthy();
    link = match![0];
  }).toPass({ timeout: 20_000 });
  return link;
}

/** The link's path + query on this test's base URL. */
function onBase(link: string) {
  const u = new URL(link);
  return `${u.pathname}${u.search}`;
}

async function choosePassword(page: Page, link: string, password: string) {
  await page.goto(onBase(link));
  await expect(page.getByTestId("set-password-form")).toBeVisible();
  await page.getByLabel(/Choose a password|New password/).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Save password" }).click();
  await page.waitForURL((u) => u.pathname === "/login" && u.searchParams.get("password_set") === "1", {
    timeout: 30_000,
  });
  await expect(page.getByTestId("password-set-notice")).toBeVisible();
}

test("Admin invites; the emailed link sets a password once; the invitee signs in", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  // 403 without the token on a dev server, 404 in a production build.
  const outbox = await request.get("/api/dev/outbox");
  test.skip(outbox.status() === 404, "no /api/dev/outbox: needs a development server");
  const stamp = Date.now().toString(36);
  const email = `invitee-${stamp}@example.com`;
  const name = `Ivy Invitee ${stamp}`;
  const password = `Chosen-${stamp}-Pass!`;
  const newPassword = `Second-${stamp}-Pass!`;

  // ---- Admin: invite from Settings → Users.
  const adminCtx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const admin = await adminCtx.newPage();
  await login(admin, ADMIN.email, ADMIN.password);
  await admin.goto("/admin/users");
  const invite = admin.locator("details", { hasText: "Email invite without a password" });
  await invite.locator("summary").click();
  await invite.getByLabel("Name").fill(name);
  await invite.getByLabel("Email").fill(email);
  await invite.getByLabel("Role").selectOption("Site Staff");
  await invite.getByRole("button", { name: "Send invite" }).click();

  const issued = admin.getByTestId("issued-link");
  await expect(issued).toBeVisible({ timeout: 30_000 });
  await expect(issued).toContainText(email);
  await expect(issued).toContainText("expires in 72 hours");
  const shownLink = await admin.getByTestId("issued-link-url").inputValue();

  // ---- The invite email in the outbox carries the same one-time link.
  const emailed = await linkFromOutbox(request, email, "invite_link");
  expect(emailed).toBe(shownLink);
  test.info().annotations.push({ type: "invite link origin", description: new URL(emailed).origin });

  // ---- Invitee: choose a password on the link, then sign in with it.
  const inviteeCtx = await browser.newContext();
  const invitee = await inviteeCtx.newPage();
  await invitee.goto(onBase(emailed));
  await expect(invitee.getByTestId("set-password-email")).toHaveValue(email);
  await expect(invitee.getByText(`Welcome, ${name}.`)).toBeVisible();
  // A typo in the confirmation does not use up the link.
  await invitee.getByLabel("Choose a password").fill(password);
  await invitee.getByLabel("Confirm password").fill(`${password}x`);
  await invitee.getByRole("button", { name: "Save password" }).click();
  await expect(invitee.getByTestId("set-password-error")).toContainText("do not match");
  await choosePassword(invitee, emailed, password);

  // The old shared default never worked for this account.
  await invitee.getByLabel("Email").fill(email);
  await invitee.getByLabel("Password", { exact: true }).fill("Password123!");
  await invitee.getByRole("button", { name: "Sign in" }).click();
  await expect(invitee.getByRole("alert")).toContainText("Invalid email or password");

  await login(invitee, email, password);
  await expect(invitee).not.toHaveURL(/\/login/);
  // Signed in as the invitee, with the role the Admin chose.
  await expect(
    invitee.getByRole("button", { name: new RegExp(`Account menu, ${name}, Site Staff`) })
  ).toBeVisible({ timeout: 30_000 });

  // ---- The same link refuses a second use.
  const otherCtx = await browser.newContext();
  const other = await otherCtx.newPage();
  await other.goto(onBase(emailed));
  await expect(other.getByTestId("set-password-invalid")).toContainText("already been used");

  // ---- Admin: send a reset link; it sets a new password and the old one stops.
  await admin.reload();
  await admin.getByTestId(`user-row-${email}`).click();
  await admin.getByRole("button", { name: "Send reset link" }).click();
  await admin.getByRole("button", { name: "Send reset link" }).last().click();
  await expect(admin.getByTestId("issued-link")).toContainText("Password reset link", {
    timeout: 30_000,
  });
  await expect(admin.getByTestId("issued-link")).toContainText(email);
  const resetLink = await linkFromOutbox(request, email, "password_reset_link");
  expect(resetLink).not.toBe(emailed);

  const resetCtx = await browser.newContext();
  const resetPage = await resetCtx.newPage();
  await choosePassword(resetPage, resetLink, newPassword);
  await resetPage.getByLabel("Email").fill(email);
  await resetPage.getByLabel("Password", { exact: true }).fill(password);
  await resetPage.getByRole("button", { name: "Sign in" }).click();
  await expect(resetPage.getByRole("alert")).toContainText("Invalid email or password");
  await login(resetPage, email, newPassword);
  await expect(resetPage).not.toHaveURL(/\/login/);

  for (const ctx of [adminCtx, inviteeCtx, otherCtx, resetCtx]) await ctx.close();
});
