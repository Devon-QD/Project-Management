/**
 * Directory soft-delete QA: create via modal → ⋮ Delete confirm → restore.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `QA Dir Delete ${stamp}`;
const SCREENSHOT =
  process.env.DIRECTORY_DELETE_SCREENSHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/directory-delete.png"
  );

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const result = {
  ok: false,
  name: NAME,
  screenshot: SCREENSHOT,
  confirmOpened: false,
  deletedFromList: false,
  onDeletedPage: false,
  restored: false,
  errors: [],
};

async function loginAdmin() {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

try {
  await loginAdmin();
  await page.goto(`${BASE}/directory`, { waitUntil: "networkidle" });

  await page.getByTestId("add-company").click();
  const addDialog = page.getByTestId("add-company-dialog");
  await addDialog.waitFor({ timeout: 8000 });
  await addDialog.getByLabel("Name").fill(NAME);
  await addDialog.locator("select[name='company_type']").selectOption("contractor");
  await page.getByTestId("add-company-submit").click();

  const row = page.locator(`[data-testid="directory-row"][data-company-name="${NAME}"]`);
  await row.waitFor({ timeout: 10000 });
  await row.getByTestId("directory-company-menu").click();
  await page.getByTestId("directory-company-menu-delete").click();

  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 8000 });
  result.confirmOpened = true;
  fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
  await dialog.screenshot({ path: SCREENSHOT });

  await page.getByRole("button", { name: /^Delete company$/i }).click();
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: "networkidle" });
  result.deletedFromList =
    (await page.locator(`[data-company-name="${NAME}"]`).count()) === 0;

  await page.goto(`${BASE}/directory/deleted`, { waitUntil: "networkidle" });
  const deletedRow = page.locator("tr", { hasText: NAME });
  await deletedRow.waitFor({ timeout: 10000 });
  result.onDeletedPage = true;
  await deletedRow.getByTestId("restore-company").click();
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: "networkidle" });
  result.restored = (await page.locator("tr", { hasText: NAME }).count()) === 0;
  await page.goto(`${BASE}/directory`, { waitUntil: "networkidle" });
  result.restored =
    result.restored &&
    (await page.locator(`[data-company-name="${NAME}"]`).count()) > 0;

  if (result.restored) {
    const liveRow = page.locator(`[data-testid="directory-row"][data-company-name="${NAME}"]`);
    await liveRow.getByTestId("directory-company-menu").click();
    await page.getByTestId("directory-company-menu-delete").click();
    await page.getByRole("button", { name: /^Delete company$/i }).click();
    await page.waitForTimeout(800);
  }

  result.ok =
    result.confirmOpened &&
    result.deletedFromList &&
    result.onDeletedPage &&
    result.restored &&
    fs.existsSync(SCREENSHOT);
} catch (e) {
  result.errors.push(String(e?.stack || e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
