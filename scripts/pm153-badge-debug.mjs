/**
 * Debug: after admin rename of viewer, does viewer session/badge show new name?
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const NEW_NAME = `Vince Badge ${stamp}`;
const CUSTOM_PASS = `CustomPass${stamp}!!`;

const out = { NEW_NAME, buildId: null, steps: [] };

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

async function loginAdmin() {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(
    (u) => u.pathname === "/login/mfa" || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code/i).fill("123456");
    await page.getByRole("button", { name: /^Verify$/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 20000,
    });
  }
}

try {
  const probe = await page.goto(`${BASE}/login`, {
    waitUntil: "domcontentloaded",
  });
  out.buildId = probe?.headers()?.["x-pm-tu-build"] ?? null;

  await loginAdmin();
  await page.goto(`${BASE}/admin/users`, { waitUntil: "networkidle" });
  const row = page.getByTestId("user-row-viewer@pm-tu.local");
  await row.waitFor({ timeout: 10000 });
  await row.click();
  const panel = page.getByTestId("users-edit-panel");
  await panel.waitFor({ timeout: 5000 });
  out.steps.push({
    s: "row_before",
    text: (await row.innerText()).slice(0, 120),
  });

  await panel.getByRole("button", { name: "Edit name", exact: true }).click();
  await panel.getByLabel(/Edit name for viewer@pm-tu.local/i).fill(NEW_NAME);
  await panel.getByRole("button", { name: /^Save$/i }).click();
  await page.getByText(/Name updated/i).waitFor({ timeout: 10000 });
  out.steps.push({
    s: "row_after",
    hasNew: (await row.innerText()).includes(NEW_NAME),
    text: (await row.innerText()).slice(0, 160),
  });

  await panel.getByRole("button", { name: "Set password", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 5000 });
  await dialog.getByLabel(/^New password$/i).fill(CUSTOM_PASS);
  await dialog.getByLabel(/Confirm password/i).fill(CUSTOM_PASS);
  await dialog.getByRole("button", { name: /Save password/i }).click();
  await page.getByText(/Password updated/i).waitFor({ timeout: 10000 });
  out.steps.push({ s: "password_set", ok: true });

  await context.clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("viewer@pm-tu.local");
  await page.getByLabel("Password").fill(CUSTOM_PASS);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  out.steps.push({ s: "viewer_login", url: page.url() });

  // Inspect avatar initials before opening menu
  const avatarText = await page
    .locator('button[aria-label="Account menu"]')
    .innerText()
    .catch(() => null);
  out.steps.push({ s: "avatar_initials", avatarText });

  // Expected initials from NEW_NAME
  const parts = NEW_NAME.trim().split(/\s+/);
  const expectInit =
    parts.length >= 2
      ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
      : parts[0].slice(0, 2).toUpperCase();
  out.steps.push({ s: "expect_initials", expectInit });

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.waitForTimeout(600);

  const menuVisible = await page
    .locator('[data-slot="dropdown-menu-content"], [role="menu"]')
    .first()
    .isVisible()
    .catch(() => false);
  const menuTexts = await page
    .locator(
      '[data-slot="dropdown-menu-content"] span, [role="menu"] span, [data-slot="dropdown-menu-content"] div'
    )
    .allTextContents()
    .catch(() => []);
  const exactNameCount = await page.getByText(NEW_NAME, { exact: true }).count();
  const looseNameCount = await page.getByText(NEW_NAME).count();
  const hasVinceViewer = await page.getByText("Vince Viewer", { exact: true }).count();
  const cookies = await context.cookies();
  const sessionCookie = cookies.find((c) => /session|pm/i.test(c.name));

  out.steps.push({
    s: "menu",
    menuVisible,
    menuTexts: menuTexts.map((t) => t.trim()).filter(Boolean).slice(0, 20),
    exactNameCount,
    looseNameCount,
    hasVinceViewer,
    sessionCookieName: sessionCookie?.name ?? null,
    sessionCookieLen: sessionCookie?.value?.length ?? 0,
  });

  // Decode session payload if unsigned base64-ish
  if (sessionCookie?.value) {
    try {
      const raw = decodeURIComponent(sessionCookie.value);
      // try JWT-ish or JSON
      const partsJwt = raw.split(".");
      let decoded = null;
      if (partsJwt.length >= 2) {
        decoded = Buffer.from(partsJwt[0], "base64url").toString("utf8");
        try {
          decoded = Buffer.from(partsJwt[1], "base64url").toString("utf8");
        } catch {
          /* keep */
        }
      } else {
        decoded = Buffer.from(raw, "base64").toString("utf8");
      }
      out.steps.push({
        s: "session_decode",
        sample: decoded.slice(0, 400),
        includesNew: decoded.includes(NEW_NAME),
        includesOld: decoded.includes("Vince Viewer"),
      });
    } catch (e) {
      out.steps.push({ s: "session_decode_err", err: String(e).slice(0, 200) });
    }
  }
} catch (e) {
  out.error = String(e?.message ?? e);
} finally {
  await browser.close();
  console.log(JSON.stringify(out, null, 2));
}
