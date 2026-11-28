/**
 * QA: per-project procurement module toggle (create off → enable → disable with reminder).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const CODE = `QAPR${stamp}`;
const NAME = `QA Procurement Toggle ${stamp}`;
const SCREENSHOT =
  process.env.PROCUREMENT_TOGGLE_SCREENSHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-enable-shows.png"
  );

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const result = {
  ok: false,
  code: CODE,
  screenshot: SCREENSHOT,
  noProcTabAfterCreate: false,
  procTabAfterEnable: false,
  footprintReminder: false,
  errors: [],
};

async function loginAdmin() {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

function subNav() {
  return page.locator('nav[aria-label="Project"]');
}

try {
  await loginAdmin();
  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });

  await page.locator('input[name="template_id"]').first().check();
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(NAME);
  await page.getByLabel("Code (optional)").fill(CODE);
  await page.locator('input[name="procurement_enabled"]').uncheck();
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByRole("button", { name: /New project/i }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]+/, { timeout: 20000 });
  const projectUrl = page.url();
  const projectId = projectUrl.match(/\/projects\/([^/]+)/)?.[1];

  await page.waitForTimeout(600);
  const procLinkCount = await subNav().getByRole("link", { name: "Procurement" }).count();
  result.noProcTabAfterCreate = procLinkCount === 0;

  await subNav().getByRole("link", { name: "Settings" }).click();
  await page.waitForURL(/\/settings/, { timeout: 10000 });
  await page.getByTestId("procurement-module-toggle").check();
  await subNav()
    .getByRole("link", { name: "Procurement" })
    .waitFor({ timeout: 8000 });
  result.procTabAfterEnable =
    (await subNav().getByRole("link", { name: "Procurement" }).count()) === 1;

  await subNav().getByRole("link", { name: "Procurement" }).click();
  await page.waitForURL(/\/procurement/, { timeout: 10000 });
  await page.getByPlaceholder(/Electrical materials/i).fill(`QA pkg ${stamp}`);
  await page.getByRole("button", { name: /^Create package$/i }).click();
  await page.getByRole("heading", { name: `QA pkg ${stamp}` }).waitFor({
    timeout: 15000,
  });

  fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
  await page.screenshot({ path: SCREENSHOT, fullPage: true });

  await subNav().getByRole("link", { name: "Settings" }).click();
  await page.getByTestId("procurement-module-toggle").uncheck();
  await page.waitForTimeout(1000);

  result.footprintReminder =
  (await page.getByTestId("procurement-footprint-reminder").count()) > 0;

  result.ok =
    result.noProcTabAfterCreate &&
    result.procTabAfterEnable &&
    result.footprintReminder &&
    Boolean(projectId);
} catch (e) {
  result.errors.push(String(e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);