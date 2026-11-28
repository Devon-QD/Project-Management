/** Count live sample-data markers as d3serv. Compare two JSON files with COMPARE=path. */
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const DEMO = "00000000-0000-4000-8000-000000000501";
const OUT = process.env.RESEED_JSON ?? "/tmp/pmtu-reseed-counts.json";
const COMPARE = process.env.COMPARE ?? "";

async function login(page) {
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
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

async function countText(page, needle) {
  const html = await page.content();
  return html.split(needle).length - 1;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const counts = { ok: false, at: new Date().toISOString() };

try {
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  counts.health = health;
  await login(page);

  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle", timeout: 45000 });
  counts.portfolioChaguaramas = await countText(page, "Chaguaramas Jetty Upgrade");
  counts.portfolioBlankDemo = await countText(page, "Custom blank demo");

  await page.goto(`${BASE}/projects/${DEMO}/budget`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  counts.budgetRows = await page.locator("[data-budget-code]").count();
  counts.budget01100 = await page.locator('[data-budget-code="01-100"]').count();
  counts.budget05100 = await page.locator('[data-budget-code="05-100"]').count();
  counts.budget03200 = await page.locator('[data-budget-code="03-200"]').count();

  await page.goto(`${BASE}/projects/${DEMO}/field/photos`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  counts.photosWestBerth = await countText(page, "West berth strip-out");

  await page.goto(`${BASE}/projects/${DEMO}/field/daily-logs`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  counts.dailyLogsStripOut = await countText(page, "Strip-out continued on west berth");

  await page.goto(`${BASE}/projects/${DEMO}/control`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  counts.rfiPile = await countText(page, "Pile length clarification");

  await page.goto(`${BASE}/projects/${DEMO}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  counts.steelPackage = await countText(page, "Jetty structural steel package");

  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  counts.announcementFx = await countText(page, "FX rate reminder");

  counts.ok = true;
} finally {
  await browser.close();
}

if (COMPARE) {
  const before = JSON.parse(fs.readFileSync(COMPARE, "utf8"));
  const keys = Object.keys(counts).filter(
    (k) => k !== "ok" && k !== "at" && k !== "health"
  );
  const grew = keys.filter((k) => Number(counts[k]) > Number(before[k]));
  counts.comparedTo = COMPARE;
  counts.grew = grew;
  if (grew.length) counts.ok = false;
}

fs.writeFileSync(OUT, JSON.stringify(counts, null, 2));
console.log(JSON.stringify(counts, null, 2));
if (!counts.ok) process.exit(1);
