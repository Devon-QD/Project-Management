/** Login, confirm budget field owners, screenshot. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.BUDGET_COST_OWNERS_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/budget-cost-owners.png"
  );

const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";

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
const context = await browser.newContext({
  viewport: { width: 1440, height: 1100 },
  colorScheme: "dark",
});
await context.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
});
const page = await context.newPage();
const result = { ok: false, out: OUT };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  const url = `${BASE}/projects/${DEMO_PROJECT}/budget`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-budget-code="01-100"]', { timeout: 15000 });

  const original = page.getByLabel("Original 01-100");
  const forecast = page.getByLabel("Forecast 01-100");
  result.hasOriginalInput = await original.count();
  result.hasForecastInput = await forecast.count();
  result.hasCommittedInput = await page.getByLabel(/Committed 01-100/i).count();
  result.hasActualInput = await page.getByLabel(/Actual 01-100/i).count();
  result.hasRevisedInput = await page.getByLabel(/Revised 01-100/i).count();

  const row = page.locator('[data-budget-code="01-100"]');
  result.revisedText = (await row.locator("td").nth(2).innerText()).trim();
  result.committedText = (await row.locator("td").nth(3).innerText()).trim();
  result.actualText = (await row.locator("td").nth(4).innerText()).trim();
  result.description = await page.getByText(/Revised comes from approved change orders/i).count();
  result.footnote = await page.getByText(/Revised stays on Control change orders/i).count();

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/cost`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  result.costCodeRequired = await page.locator('select[name="cost_code_id"][required]').count();
  result.costEmptyOption = await page
    .locator('select[name="cost_code_id"] option[value=""]')
    .count();

  await page.goto(`${BASE}/procurement/orders`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  result.poCostCodeRequired = await page.locator('select[name="cost_code_id"][required]').count();

  await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-budget-code="01-100"]', { timeout: 15000 });
  await page.screenshot({ path: OUT, fullPage: false });

  result.ok =
    result.hasOriginalInput === 1 &&
    result.hasForecastInput === 1 &&
    result.hasCommittedInput === 0 &&
    result.hasActualInput === 0 &&
    result.hasRevisedInput === 0 &&
    result.description >= 1 &&
    result.footnote >= 1 &&
    result.costCodeRequired >= 1 &&
    result.poCostCodeRequired >= 1;
  if (!result.ok) result.error = "owner lock UI check failed";
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    await page.screenshot({ path: OUT, fullPage: false });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
