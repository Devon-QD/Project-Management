/** Login, edit a CHAG-01 budget line, refresh, screenshot. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.BUDGET_LINE_OWNS_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/budget-line-owns.png"
  );

const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const ORIGINAL = "161000";
const FORECAST = "172000";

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

function cellText(row, index) {
  return row.locator("td").nth(index).innerText();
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

  const row = page.locator('[data-budget-code="01-100"]');
  const committedBefore = (await cellText(row, 3)).trim();
  const actualBefore = (await cellText(row, 4)).trim();

  const originalNow = await page.getByLabel("Original 01-100").inputValue();
  const forecastNow = await page.getByLabel("Forecast 01-100").inputValue();
  const alreadySet =
    (originalNow === ORIGINAL || originalNow === "161000.00") &&
    (forecastNow === FORECAST || forecastNow === "172000.00");
  if (!alreadySet) {
    await page.getByLabel("Original 01-100").fill(ORIGINAL);
    await page.getByLabel("Forecast 01-100").fill(FORECAST);
    await page.getByRole("button", { name: "Save 01-100" }).click();
    await expectEnabledThenIdle(page);
  }

  await page.reload({ waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-budget-code="01-100"]', { timeout: 15000 });

  const originalAfter = await page.getByLabel("Original 01-100").inputValue();
  const forecastAfter = await page.getByLabel("Forecast 01-100").inputValue();
  const rowAfter = page.locator('[data-budget-code="01-100"]');
  const committedAfter = (await cellText(rowAfter, 3)).trim();
  const actualAfter = (await cellText(rowAfter, 4)).trim();

  result.originalAfter = originalAfter;
  result.forecastAfter = forecastAfter;
  result.committedBefore = committedBefore;
  result.committedAfter = committedAfter;
  result.actualBefore = actualBefore;
  result.actualAfter = actualAfter;
  result.originalStuck = originalAfter === ORIGINAL || originalAfter === "161000.00";
  result.forecastStuck = forecastAfter === FORECAST || forecastAfter === "172000.00";
  result.committedUnchanged = committedBefore === committedAfter;
  result.actualUnchanged = actualBefore === actualAfter;

  await page.screenshot({ path: OUT, fullPage: false });
  result.ok =
    result.originalStuck &&
    result.forecastStuck &&
    result.committedUnchanged &&
    result.actualUnchanged;
  if (!result.ok) result.error = "persist or drift check failed";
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

async function expectEnabledThenIdle(page) {
  const save = page.getByRole("button", { name: "Save 01-100" });
  await page.waitForTimeout(500);
  for (let i = 0; i < 40; i++) {
    const label = (await save.textContent()) ?? "";
    const disabled = await save.isDisabled();
    if (!label.includes("Saving") && disabled) return;
    await page.waitForTimeout(250);
  }
}
