/** Capture dashboard-no-health-card.png — header health remains, duplicate Health KPI gone. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.DASHBOARD_NO_HEALTH_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/dashboard-no-health-card.png"
  );
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const DASHBOARD = `${BASE}/projects/${DEMO_PROJECT}/dashboard`;

async function loginAdmin(page) {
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

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const result = {
  ok: false,
  out: OUT,
  url: DASHBOARD,
  headerHealth: null,
  kpiLabels: [],
  healthKpiPresent: null,
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(DASHBOARD, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector("h2", { timeout: 15000 });

  const header = page.locator("h1").locator("xpath=ancestor::div[contains(@class,'space-y-2')][1]");
  const headerHealth = header.getByText(/^(On track|At risk|Delayed|No data)$/);
  await headerHealth.first().waitFor({ timeout: 10000 });
  result.headerHealth = (await headerHealth.first().textContent())?.trim() ?? null;

  const kpiTiles = page.locator('[data-slot="kpi-tile"]');
  await kpiTiles.first().waitFor({ timeout: 10000 });
  const labels = [];
  const count = await kpiTiles.count();
  for (let i = 0; i < count; i++) {
    const label = (await kpiTiles.nth(i).locator("p").first().textContent())?.trim() ?? "";
    labels.push(label);
  }
  result.kpiLabels = labels;
  result.healthKpiPresent = labels.some((l) => /^health$/i.test(l));

  const heading = page.getByRole("heading", { name: "Project dashboard" });
  await heading.waitFor({ timeout: 5000 });

  if (!result.headerHealth) throw new Error("header health missing");
  if (result.healthKpiPresent) throw new Error(`Health KPI still present: ${labels.join(", ")}`);

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }
  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    await page.screenshot({
      path: OUT.replace(/\.png$/, "-error.png"),
      fullPage: false,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
