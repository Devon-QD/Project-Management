/** Capture kpi-unify.png after KPI tile pass. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.KPI_UNIFY_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/kpi-unify.png"
  );

const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";

async function loginAdmin(page) {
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

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
const result = { ok: false, out: OUT, routes: [] };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/procurement/dashboard`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-slot="kpi-tile"]', { timeout: 15000 });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-slot="kpi-tile"]', { timeout: 15000 });
  await page.getByRole("columnheader", { name: /leaf tasks/i }).waitFor({ timeout: 10000 });
  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/dashboard`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.waitForSelector('[data-slot="kpi-tile"]', { timeout: 15000 });
  await page.screenshot({ path: OUT, fullPage: false });
  result.routes = ["/procurement/dashboard", "/", `/projects/${DEMO_PROJECT}/dashboard`];
  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);