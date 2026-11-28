/**
 * Polish pass QA: login and capture key pages after PageShell / square KPI fixes.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const MEDIA =
  process.env.POLISH_MEDIA_DIR ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media"
  );

const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";

const SHOTS = [
  { file: "polish-portfolio.png", path: "/" },
  { file: "polish-directory.png", path: "/directory" },
  { file: "polish-tasks.png", path: `/projects/${DEMO_PROJECT}/tasks` },
  { file: "polish-gantt.png", path: `/projects/${DEMO_PROJECT}/schedule` },
  { file: "polish-procurement-dashboard.png", path: "/procurement/dashboard" },
  { file: "polish-project-dashboard.png", path: `/projects/${DEMO_PROJECT}/dashboard` },
  { file: "polish-settings-audit.png", path: "/settings/audit" },
];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const result = { ok: false, shots: [], errors: [] };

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
  fs.mkdirSync(MEDIA, { recursive: true });
  await loginAdmin();
  for (const { file, path: route } of SHOTS) {
    const out = path.join(MEDIA, file);
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: out, fullPage: false });
    result.shots.push({ file, route, out });
  }
  result.ok = true;
} catch (e) {
  result.errors.push(String(e?.message ?? e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);