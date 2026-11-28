/**
 * PM-149 smoke: admin edit name + set/reset password on /admin/users.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const NEW_NAME = `Vince Edited ${stamp}`;
const CUSTOM_PASS = `CustomPass${stamp}!!`;

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())));
});
const page = await context.newPage();

const result = {
  ok: false,
  stamp: null,
  editNameVisible: false,
  setPasswordVisible: false,
  resetPasswordVisible: false,
  nameSaved: false,
  passwordSet: false,
  passwordReset: false,
  loginWithCustom: false,
  loginWithDefault: false,
  errors: [],
};

try {
  const probe = await page.goto(`${BASE}/login`, {
    waitUntil: "domcontentloaded",
  });
  result.stamp = probe?.headers()?.["x-pm-tu-build"] ?? null;

  await page.evaluate(async () => {
    if (!("caches" in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  });

  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();

  // d3serv always hits MFA in local mode — wait for route, don't race the form
  await page.waitForURL(/\/login\/mfa/, { timeout: 20000 });
  await page.getByLabel(/code|mfa|authenticator/i).first().fill("123456");
  await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });

  await page.goto(`${BASE}/admin/users`, { waitUntil: "networkidle" });
  const row = page.getByTestId("user-row-viewer@pm-tu.local");
  await row.waitFor({ timeout: 10000 });
  await row.click();

  const panel = page.getByTestId("users-edit-panel");
  await panel.waitFor({ timeout: 5000 });

  result.editNameVisible =
    (await panel.getByRole("button", { name: "Edit name", exact: true }).count()) >
    0;
  result.setPasswordVisible =
    (await panel.getByRole("button", { name: "Set password", exact: true }).count()) >
    0;
  result.resetPasswordVisible =
    (await panel.getByRole("button", { name: "Reset password", exact: true }).count()) >
    0;

  if (!result.editNameVisible) throw new Error("Edit name missing");

  await panel.getByRole("button", { name: "Edit name", exact: true }).click();
  const nameInput = panel.getByLabel(/Edit name for viewer@pm-tu.local/i);
  await nameInput.fill(NEW_NAME);
  await panel.getByRole("button", { name: /^Save$/i }).click();
  await page.getByText(/Name updated/i).waitFor({ timeout: 10000 });
  result.nameSaved = (await row.innerText()).includes(NEW_NAME);

  await panel.getByRole("button", { name: "Set password", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 5000 });
  await dialog.getByLabel(/^New password$/i).fill(CUSTOM_PASS);
  await dialog.getByLabel(/Confirm password/i).fill(CUSTOM_PASS);
  await dialog.getByRole("button", { name: /Save password/i }).click();
  await page
    .getByText(/Password updated for viewer@pm-tu.local/i)
    .waitFor({ timeout: 10000 });
  result.passwordSet = true;

  // Sign out via profile menu if present, else hit logout form
  const profile = page.getByRole("button", { name: /profile|account|D3serv|Admin/i }).first();
  if (await profile.count()) {
    await profile.click().catch(() => {});
  }
  const logout = page.getByRole("menuitem", { name: /log out|sign out/i });
  if (await logout.count()) {
    await logout.click();
  } else {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    // Force clear session cookie via API if still logged in
    await context.clearCookies();
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  }
  await page.waitForURL(/\/login/, { timeout: 15000 }).catch(async () => {
    await context.clearCookies();
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  });

  await page.getByLabel("Email").fill("viewer@pm-tu.local");
  await page.getByLabel("Password").fill(CUSTOM_PASS);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  result.loginWithCustom = true;

  await context.clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 20000 });
  await page.getByLabel(/code|mfa|authenticator/i).first().fill("123456");
  await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });

  await page.goto(`${BASE}/admin/users`, { waitUntil: "networkidle" });
  const row2 = page.getByTestId("user-row-viewer@pm-tu.local");
  await row2.click();
  const panel2 = page.getByTestId("users-edit-panel");
  await panel2.getByRole("button", { name: "Reset password", exact: true }).click();
  const confirm = page.getByRole("button", { name: "Reset password", exact: true }).last();
  await confirm.waitFor({ timeout: 5000 });
  await confirm.click();
  await page
    .getByText(/Password for viewer@pm-tu.local reset to default/i)
    .waitFor({ timeout: 10000 });
  result.passwordReset = true;

  await context.clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("viewer@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  result.loginWithDefault = true;

  result.ok = Boolean(
    result.editNameVisible &&
      result.setPasswordVisible &&
      result.resetPasswordVisible &&
      result.nameSaved &&
      result.passwordSet &&
      result.passwordReset &&
      result.loginWithCustom &&
      result.loginWithDefault
  );
} catch (err) {
  result.errors.push(String(err?.message ?? err));
} finally {
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
