/** Capture portfolio-card-filters.png — KPI cards filter the list; whole row opens. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/portfolio-card-filters.png"
);
const OUT = process.env.PORTFOLIO_FILTER_SHOT ?? STORE_MEDIA;

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) =>
      u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login")) {
    if (page.url().includes("/login/mfa")) {
      await page.getByLabel(/Authenticator code|code/i).fill("123456");
      await page
        .getByRole("button", { name: /verify|continue|sign in/i })
        .click();
    }
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

function assertSquare(name, radius) {
  const square = /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
  if (!square) throw new Error(`${name} radius ${radius} is not square`);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = {
  ok: false,
  out: OUT,
  url: `${BASE}/`,
  filters: {},
  rowClick: null,
  radii: {},
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-testid="portfolio-kpis"]', {
    timeout: 15000,
  });
  await page.getByRole("heading", { name: "Portfolio" }).waitFor();

  const rowSel = '[data-testid="portfolio-project-row"]';
  const baseline = await page.locator(rowSel).count();
  result.filters.baselineRows = baseline;
  if (baseline < 1) throw new Error("portfolio list is empty");

  const tiles = [
    { id: "portfolio-filter-all", key: "all" },
    { id: "portfolio-filter-on-track", key: "on_track" },
    { id: "portfolio-filter-at-risk", key: "at_risk" },
    { id: "portfolio-filter-overdue", key: "overdue" },
  ];

  for (const t of tiles) {
    const loc = page.getByTestId(t.id);
    await loc.click();
    await page.waitForTimeout(150);
    const active = await loc.getAttribute("data-active");
    const pressed = await loc.getAttribute("aria-pressed");
    const rows = await page.locator(rowSel).count();
    const empty = await page.getByText("No projects match this filter.").count();
    if (active !== "true" || pressed !== "true") {
      throw new Error(`${t.key} did not show active state`);
    }
    if (t.key === "all" && rows !== baseline) {
      throw new Error(`all filter hid rows (${rows} vs ${baseline})`);
    }
    if (t.key !== "all" && rows === 0 && empty < 1) {
      throw new Error(`${t.key} emptied the list without empty copy`);
    }
    if (t.key !== "all" && rows > baseline) {
      throw new Error(`${t.key} showed more rows than baseline`);
    }
    const radius = await loc.evaluate((el) => getComputedStyle(el).borderRadius);
    assertSquare(t.key, radius);
    result.radii[t.key] = radius;
    result.filters[t.key] = { rows, active, pressed };

    await loc.click();
    await page.waitForTimeout(150);
    const cleared = await loc.getAttribute("data-active");
    const after = await page.locator(rowSel).count();
    if (cleared === "true") throw new Error(`${t.key} did not toggle off`);
    if (after !== baseline) {
      throw new Error(`${t.key} clear did not restore list (${after})`);
    }
  }

  const atRisk = page.getByTestId("portfolio-filter-at-risk");
  await atRisk.click();
  await page.waitForTimeout(200);
  const status = page.getByTestId("portfolio-filter-status");
  await status.waitFor({ timeout: 5000 });
  result.filters.statusText = (await status.textContent())?.trim() ?? "";

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }

  await atRisk.click();
  await page.waitForTimeout(150);

  const first = page.locator(rowSel).first();
  const projectId = await first.getAttribute("data-project-id");
  if (!projectId) throw new Error("row missing data-project-id");
  await first.locator("td").nth(2).click();
  await page.waitForURL((u) => u.pathname.includes(`/projects/${projectId}`), {
    timeout: 15000,
  });
  result.rowClick = { projectId, url: page.url() };

  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    const failOut = OUT.replace(/\.png$/, "-error.png");
    await page.screenshot({ path: failOut, fullPage: true });
    result.failShot = failOut;
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
