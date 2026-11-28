/** QA /admin/users delete: red confirm, hard-delete, self/last-admin guards. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/admin-user-delete.png");

const stamp = Date.now().toString(36).slice(-6);
const NEW_EMAIL = `qa.delete.${stamp}@pm-tu.local`;
const NEW_NAME = `QA Delete ${stamp}`;
const NEW_PASS = `DeletePass${stamp}!`;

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
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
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
  shot: SHOT,
  email: NEW_EMAIL,
  checks: [],
  health: null,
};

function check(name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

try {
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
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

  const form = page.getByTestId("create-user-form");
  await form.waitFor({ timeout: 10000 });
  await form.getByLabel(/^Name$/i).fill(NEW_NAME);
  await form.getByLabel(/^Email$/i).fill(NEW_EMAIL);
  await form.getByLabel(/^Role$/i).selectOption("Viewer");
  await form.getByLabel(/^Password$/i).fill(NEW_PASS);
  await form.getByLabel(/Confirm password/i).fill(NEW_PASS);
  await form.getByTestId("create-user-submit").click();
  await page.getByText(`Created ${NEW_EMAIL}`).waitFor({ timeout: 15000 });
  check("created_target", true, NEW_EMAIL);

  const createdRow = page.getByTestId(`user-row-${NEW_EMAIL}`);
  await createdRow.waitFor({ timeout: 8000 });
  await createdRow.click();

  const editPanel = page.getByTestId("users-edit-panel");
  await editPanel.waitFor({ timeout: 8000 });
  const deleteBtn = editPanel.getByTestId("delete-user");
  await deleteBtn.waitFor({ timeout: 8000 });
  const enableDeadline = Date.now() + 8000;
  while (Date.now() < enableDeadline && !(await deleteBtn.isEnabled())) {
    await page.waitForTimeout(100);
  }
  check("delete_enabled", await deleteBtn.isEnabled(), "throwaway user");
  const deleteClass = (await deleteBtn.getAttribute("class")) ?? "";
  check(
    "delete_red",
    deleteClass.includes("bg-destructive") || deleteClass.includes("destructive"),
    deleteClass.slice(0, 80)
  );

  await deleteBtn.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 8000 });
  const confirmBtn = dialog.getByRole("button", { name: "Delete user", exact: true });
  await confirmBtn.waitFor({ timeout: 5000 });
  const confirmClass = (await confirmBtn.getAttribute("class")) ?? "";
  check(
    "confirm_red",
    confirmClass.includes("bg-destructive") || confirmClass.includes("destructive"),
    confirmClass.slice(0, 80)
  );

  await page.screenshot({ path: SHOT, fullPage: true });
  result.shotBytes = fs.statSync(SHOT).size;

  await confirmBtn.click();
  await page.getByText(`Deleted ${NEW_EMAIL}`).waitFor({ timeout: 15000 });
  check("deleted_copy", true, "success mentions deleted");
  check(
    "row_gone",
    (await page.getByTestId(`user-row-${NEW_EMAIL}`).count()) === 0,
    NEW_EMAIL
  );

  await logout(page);
  await page.getByLabel("Email").fill(NEW_EMAIL);
  await page.getByLabel("Password").fill(NEW_PASS);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForTimeout(1500);
  const afterDeletePath = new URL(page.url()).pathname;
  const loginAlert = page.getByRole("alert");
  const alertText =
    (await loginAlert.count()) > 0
      ? ((await loginAlert.first().textContent()) ?? "").trim()
      : "";
  check(
    "deleted_cannot_login",
    afterDeletePath.startsWith("/login"),
    `${afterDeletePath} ${alertText}`
  );

  await login(page, "d3serv@outlook.com", "Password1");
  await page.goto(`${BASE}/admin/users`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await forceDark(page);
  const selfRow = page.getByTestId("user-row-d3serv@outlook.com");
  await selfRow.click();
  const selfPanel = page.getByTestId("users-edit-panel");
  const selfDelete = selfPanel.getByTestId("delete-user");
  await selfDelete.waitFor({ timeout: 8000 });
  check("self_delete_disabled", !(await selfDelete.isEnabled()), "signed-in account");
  check(
    "self_guard_copy",
    ((await selfPanel.innerText()) ?? "").includes("signed-in account"),
    "helper text"
  );

  const adminRow = page.getByTestId("user-row-admin@pm-tu.local");
  if ((await adminRow.count()) > 0) {
    await adminRow.click();
    const otherAdminDelete = page
      .getByTestId("users-edit-panel")
      .getByTestId("delete-user");
    await otherAdminDelete.waitFor({ timeout: 8000 });
    check(
      "other_admin_delete_enabled",
      await otherAdminDelete.isEnabled(),
      "Anya is not last admin while d3serv exists"
    );
  }

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.message ?? err);
  const failShot = path.join(STORE, "media/admin-user-delete-fail.png");
  await page.screenshot({ path: failShot, fullPage: true }).catch(() => {});
  result.failShot = failShot;
} finally {
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
