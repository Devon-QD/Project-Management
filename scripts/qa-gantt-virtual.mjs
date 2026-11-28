/**
 * Live Adventure Housing: Gantt virtualizes 371 rows (DOM window, not all bars).
 * No sample insert. d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-gantt-virtual.mjs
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
  virtual: {},
  readyMs: null,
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

function virtAttrs(board) {
  return board.evaluate((el) => ({
    virtual: el.hasAttribute("data-gantt-virtual"),
    rowCount: Number(el.getAttribute("data-gantt-row-count") ?? 0),
    start: Number(el.getAttribute("data-gantt-virtual-start") ?? -1),
    end: Number(el.getAttribute("data-gantt-virtual-end") ?? -1),
    rendered: Number(el.getAttribute("data-gantt-virtual-rendered") ?? 0),
    tableRows: el.querySelectorAll("[data-testid='gantt-table-rows'] [data-testid^='gantt-row-']").length,
    chartBars: el.querySelectorAll("[data-testid='gantt-chart-rows'] [data-testid^='gantt-bar-']").length,
    progressFills: el.querySelectorAll("[data-slot='progress-fill'], [data-testid^='gantt-pct-']").length,
  }));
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

  const t0 = Date.now();
  await page.goto(`${BASE}/projects/${PRJ007}/schedule`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("[data-testid='gantt-timeline']").waitFor({ timeout: 60000 });
  result.readyMs = Date.now() - t0;
  await page.locator("[data-gantt-virtual]").waitFor({ timeout: 15000 });

  const board = page.locator("[data-gantt-board]").first();
  result.virtual.collapsed = await virtAttrs(board);
  await page.screenshot({
    path: path.join(OUT, "gantt-virtual-collapsed.png"),
    fullPage: false,
  });

  await page.getByRole("button", { name: "Expand all" }).click();
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-gantt-board]");
    return Number(el?.getAttribute("data-gantt-row-count") ?? 0) >= 300;
  }, { timeout: 20000 });
  await page.waitForTimeout(200);

  const top = await virtAttrs(board);
  result.virtual.top = top;
  check("virtual flag", top.virtual);
  check("row count is 371-class", top.rowCount >= 300, JSON.stringify(top));
  check(
    "DOM window << total",
    top.rendered < top.rowCount && top.rendered > 0 && top.tableRows <= top.rendered + 2,
    JSON.stringify(top)
  );
  check("chart bars match window", top.chartBars <= top.rendered + 2, JSON.stringify(top));

  await page.screenshot({
    path: path.join(OUT, "gantt-virtual-top.png"),
    fullPage: false,
  });

  const chart = page.locator("[data-testid='gantt-chart-pane']");
  await chart.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 2;
  });
  await page.waitForTimeout(250);
  const mid = await virtAttrs(board);
  result.virtual.mid = mid;
  check("scrolled window moved", mid.start > 0, JSON.stringify(mid));
  check(
    "mid still windowed",
    mid.rendered < mid.rowCount && mid.tableRows <= mid.rendered + 2,
    JSON.stringify(mid)
  );

  await page.screenshot({
    path: path.join(OUT, "gantt-virtual-mid.png"),
    fullPage: false,
  });

  await chart.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(250);
  const bot = await virtAttrs(board);
  result.virtual.bottom = bot;
  check("bottom window near end", bot.end === bot.rowCount, JSON.stringify(bot));

  await page.screenshot({
    path: path.join(OUT, "gantt-virtual-bottom.png"),
    fullPage: false,
  });

  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "gantt-virtual-qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
