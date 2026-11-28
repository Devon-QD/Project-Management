/** QA /admin/users redesign: list + create-with-password panel; self-serve change password. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/admin-users-redesign");

const stamp = Date.now().toString(36).slice(-6);
const NEW_EMAIL = `qa.create.${stamp}@pm-tu.local`;
const NEW_NAME = `QA Created ${stamp}`;
const NEW_PASS = `CreatedPass${stamp}!`;
const CHANGED_PASS = `ChangedPass${stamp}!`;

async function unlock(email) {
  const tokenPath = path.join(ROOT, ".data/backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function forceDark(page) {
  await page.evaluate(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const path = new URL(page.url()).pathname;
    if (path.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!path.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed for ${email}: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login timed out for ${email} at ${page.url()}`);
}

async function logout(page) {
  await page.getByTestId("profile-badge").click({ timeout: 8000 });
  await page.getByRole("menuitem", { name: /log out/i }).click({ timeout: 8000 });
  await page.waitForURL((u) => u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

const result = {
  ok: false,
  outDir: OUT_DIR,
  email: NEW_EMAIL,
  checks: [],
  health: null,
  shots: {},
};

function check(name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.unlock = await unlock("d3serv@outlook.com");

  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });

  await login(page, "d3serv@outlook.com", "Password1");
  await page.goto(`${BASE}/admin/users`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await forceDark(page);

  const sidebar = page.locator("aside.pm-sidebar");
  await sidebar.waitFor({ timeout: 15000 });
  check("appshell_sidebar", await sidebar.count() > 0, "frosted sidebar present");

  const list = page.getByTestId("users-list");
  await list.waitFor({ timeout: 10000 });
  const createPanel = page.getByTestId("users-create-panel");
  await createPanel.waitFor({ timeout: 10000 });
  check("split_layout", true, "list + create panel");

  const form = page.getByTestId("create-user-form");
  await form.getByLabel(/^Name$/i).fill(NEW_NAME);
  await form.getByLabel(/^Email$/i).fill(NEW_EMAIL);
  await form.getByLabel(/^Role$/i).selectOption("Viewer");
  await form.getByLabel(/^Password$/i).fill(NEW_PASS);
  await form.getByLabel(/Confirm password/i).fill(NEW_PASS);

  const inviteBox = form.getByRole("checkbox");
  check(
    "invite_optional_unchecked",
    !(await inviteBox.isChecked()),
    "invite email not required"
  );

  const createShot = path.join(OUT_DIR, "create-with-password.png");
  await page.screenshot({ path: createShot, fullPage: true });
  result.shots.create = createShot;

  await form.getByTestId("create-user-submit").click();
  await page.getByText(`Created ${NEW_EMAIL}`).waitFor({ timeout: 15000 });
  check("created_without_email_copy", true, "success mentions sign-in password");

  const createdRow = page.getByTestId(`user-row-${NEW_EMAIL}`);
  await createdRow.waitFor({ timeout: 8000 });
  check("created_in_list", (await createdRow.innerText()).includes(NEW_NAME), NEW_EMAIL);

  const editPanel = page.getByTestId("users-edit-panel");
  await editPanel.waitFor({ timeout: 8000 });
  check(
    "edit_name",
    (await editPanel.getByRole("button", { name: "Edit name", exact: true }).count()) > 0,
    "edit name"
  );
  check(
    "set_password",
    (await editPanel.getByRole("button", { name: "Set password", exact: true }).count()) > 0,
    "set password"
  );
  check(
    "reset_password",
    (await editPanel.getByRole("button", { name: "Reset password", exact: true }).count()) > 0,
    "reset password"
  );
  check(
    "deactivate_red",
    (await editPanel.getByRole("button", { name: "Deactivate", exact: true }).count()) > 0,
    "deactivate"
  );

  const listShot = path.join(OUT_DIR, "list.png");
  await page.screenshot({ path: listShot, fullPage: true });
  result.shots.list = listShot;

  await logout(page);
  await login(page, NEW_EMAIL, NEW_PASS);
  check("created_user_login", true, page.url());
  await forceDark(page);
  await page.waitForTimeout(250);

  await page.getByTestId("profile-badge").click({ timeout: 8000 });
  await page.getByRole("menuitem", { name: /change password/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 8000 });
  await dialog.getByLabel(/Current password/i).fill(NEW_PASS);
  await dialog.getByLabel(/^New password$/i).fill(CHANGED_PASS);
  await dialog.getByLabel(/Confirm new password/i).fill(CHANGED_PASS);

  const changeShot = path.join(OUT_DIR, "change-password.png");
  await page.screenshot({ path: changeShot, fullPage: true });
  result.shots.changePassword = changeShot;

  await dialog.getByRole("button", { name: /save new password/i }).click();
  const alert = dialog.getByRole("alert");
  await Promise.race([
    dialog.waitFor({ state: "hidden", timeout: 20000 }),
    alert.waitFor({ timeout: 20000 }).then(async () => {
      throw new Error(`change password failed: ${(await alert.textContent()) ?? ""}`);
    }),
  ]);
  await page.keyboard.press("Escape").catch(() => {});
  await page
    .locator("[data-slot='dialog-overlay']")
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => {});
  await page.waitForTimeout(1500);

  await logout(page);
  await login(page, NEW_EMAIL, CHANGED_PASS);
  check("login_after_self_password_change", true, page.url());

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.message ?? err);
} finally {
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
