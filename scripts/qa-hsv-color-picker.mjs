/**
 * Capture org settings HSV colour picker.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const SCREENSHOT =
  process.env.HSV_SCREENSHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/hsv-color-picker.png"
  );

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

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
  fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
  await loginAdmin();
  await page.goto(`${BASE}/settings/organization`, { waitUntil: "networkidle", timeout: 30000 });
  await page.getByTestId("hsv-color-picker").waitFor({ timeout: 15000 });
  await page.waitForTimeout(400);
  await page.getByTestId("hsv-color-picker").screenshot({ path: SCREENSHOT });
  console.log(JSON.stringify({ ok: true, screenshot: SCREENSHOT }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
  process.exitCode = 1;
} finally {
  await browser.close();
}