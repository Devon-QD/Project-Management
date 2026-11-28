/**
 * Live what-if overlay: compare dates without moving stored task dates.
 * Discards the overlay so no leftover rows remain.
 *   node scripts/qa-whatif.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/score-lift");
const PRJ007 = "34e582f6-1f21-4895-887a-ecfc18c5d590";

const result = {
  ok: false,
  health: null,
  before: {},
  overlay: {},
  after: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const page = await context.newPage();

try {
  fs.mkdirSync(OUT, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page);
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await page.goto(`${BASE}/projects/${PRJ007}/schedule`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("[data-whatif-panel]").waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Expand all" }).click();
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-gantt-board]");
    return Number(el?.getAttribute("data-gantt-row-count") ?? 0) >= 300;
  });

  const leaf = page
    .locator('[data-testid="gantt-table-pane"] [data-gantt-leaf="1"]')
    .first();
  await leaf.waitFor({ timeout: 15000 });
  const taskTitle = (await leaf.getAttribute("data-title"))?.trim();
  await leaf.locator("button").first().click();
  await page
    .locator('[data-testid^="gantt-row-"][data-gantt-selected="true"]')
    .first()
    .waitFor({ timeout: 8000 });
  const startBefore = await leaf.locator(".tabular-nums").nth(1).textContent();
  result.before = { taskTitle, startBefore };

  await page.getByTestId("whatif-toggle").click();
  await page.locator("[data-whatif-active='1']").waitFor({ timeout: 10000 });
  if (await page.getByTestId("whatif-discard").count()) {
    await page.getByTestId("whatif-discard").click();
    await page.locator("[data-whatif-active='1']").waitFor({
      state: "detached",
      timeout: 10000,
    });
    await leaf.locator("button").first().click();
    await page.getByTestId("whatif-toggle").click();
    await page.locator("[data-whatif-active='1']").waitFor({ timeout: 10000 });
  }
  await page.getByTestId("whatif-plus-7").waitFor({ timeout: 10000 });
  await page.getByTestId("whatif-plus-7").click();
  await page.getByTestId("whatif-count").waitFor({ timeout: 15000 });
  await page.waitForFunction(() => {
    const banner = document.querySelector("[data-testid='whatif-count']");
    const bars = document.querySelectorAll(
      "[data-testid^='gantt-whatif-overlay-']"
    );
    return Boolean(banner?.textContent?.match(/[1-9]/)) && bars.length >= 1;
  }, { timeout: 20000 });
  result.overlay.count = await page.locator("[data-testid^='gantt-whatif-overlay-']").count();
  result.overlay.banner = await page.getByTestId("whatif-count").innerText();
  const startDuring = await leaf.locator(".tabular-nums").nth(1).textContent();
  result.overlay.startDuring = startDuring;
  check("overlay present", result.overlay.count >= 1);
  check("stored start unchanged in table", startDuring === startBefore, `${startBefore} vs ${startDuring}`);

  await page.locator("[data-whatif-panel]").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, "whatif-overlay.png"), fullPage: false });

  await page.getByTestId("whatif-discard").click();
  await page.waitForTimeout(400);
  result.after.overlayGone = (await page.locator("[data-testid^='gantt-whatif-overlay-']").count()) === 0;
  result.after.start = await leaf.locator(".tabular-nums").nth(1).textContent();
  check("discard removes overlay", result.after.overlayGone);
  check("stored start still unchanged", result.after.start === startBefore, result.after.start);

  await page.screenshot({ path: path.join(OUT, "whatif-discarded.png"), fullPage: false });
  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "whatif-qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
