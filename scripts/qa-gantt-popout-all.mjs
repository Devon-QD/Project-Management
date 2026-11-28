/**
 * Live Gantt pop-out on every Gantt surface (Masters + project Schedule).
 * Chart-only second screen, no sidebar. No sample insert.
 * d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-gantt-popout-all.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/gantt-popout-all");
const PRJ007 = "34e582f6-1f21-4895-887a-ecfc18c5d590";

const result = {
  ok: false,
  health: null,
  pages: {},
  master: {},
  schedule: {},
  shots: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

function main(page) {
  return page.locator("#main-content");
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

async function shot(pageOrPopup, name) {
  const file = path.join(OUT, `${name}.png`);
  await pageOrPopup.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

function popoutChrome(popup) {
  return popup.evaluate(() => ({
    url: location.pathname,
    variant:
      document
        .querySelector("[data-gantt-variant]")
        ?.getAttribute("data-gantt-variant") ?? null,
    kind:
      document
        .querySelector("[data-gantt-popout-kind]")
        ?.getAttribute("data-gantt-popout-kind") ?? null,
    sidebar: Boolean(
      document.querySelector(".pm-sidebar-dock, [data-slot='sidebar']")
    ),
    topbar: Boolean(document.querySelector("[data-slot='top-bar']")),
    kpi: Boolean(
      document.querySelector("[data-testid='gantt-overall-progress']")
    ),
    zoom: Boolean(document.querySelector('[aria-label="Zoom"]')),
    shell: Boolean(document.querySelector("[data-gantt-popout-shell]")),
    table: Boolean(document.querySelector("[data-testid='gantt-table-pane']")),
    chart: Boolean(document.querySelector("[data-testid='gantt-chart-pane']")),
    handle: Boolean(
      document.querySelector("[data-testid='gantt-split-handle']")
    ),
    open: Boolean(document.querySelector("[data-testid='gantt-open-popout']")),
  }));
}

async function dockedChrome(page) {
  return page.evaluate(() => ({
    kpi: Boolean(
      document.querySelector("[data-testid='gantt-overall-progress']")
    ),
    chart: Boolean(document.querySelector("[data-testid='gantt-chart-pane']")),
    handle: Boolean(
      document.querySelector("[data-testid='gantt-split-handle']")
    ),
    table: Boolean(document.querySelector("[data-testid='gantt-table-pane']")),
    zoom: Boolean(document.querySelector('[aria-label="Zoom"]')),
    today: [...document.querySelectorAll("button")].some(
      (b) => b.textContent?.trim() === "Today"
    ),
    horizon: Boolean(document.querySelector("[data-testid='gantt-horizon']")),
    expand: [...document.querySelectorAll("button")].some(
      (b) => b.textContent?.trim() === "Expand all"
    ),
    collapse: [...document.querySelectorAll("button")].some(
      (b) => b.textContent?.trim() === "Collapse all"
    ),
    wbs: [...document.querySelectorAll("button")].some((b) =>
      b.textContent?.includes("WBS level 2")
    ),
    open: Boolean(document.querySelector("[data-testid='gantt-open-popout']")),
    editMembers: [...document.querySelectorAll("a")].some((a) =>
      a.textContent?.includes("Edit members")
    ),
  }));
}

async function waitDocked(page) {
  await page.locator('[data-gantt-docked="true"]').first().waitFor({
    timeout: 8000,
  });
  const deadline = Date.now() + 8000;
  let chrome = await dockedChrome(page);
  while (Date.now() < deadline) {
    if (!chrome.kpi && !chrome.chart && !chrome.handle && chrome.table && chrome.open) {
      return chrome;
    }
    await page.waitForTimeout(150);
    chrome = await dockedChrome(page);
  }
  return chrome;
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

  await page.goto(`${BASE}/masters`, { waitUntil: "domcontentloaded" });
  await main(page).getByTestId("masters-table").waitFor({ timeout: 20000 });
  const masterLink = main(page)
    .locator('a[href^="/masters/"]')
    .filter({ hasNotText: /new master/i })
    .first();
  await masterLink.waitFor({ timeout: 15000 });
  const masterHref = await masterLink.getAttribute("href");
  check("live master link", Boolean(masterHref && /\/masters\/[0-9a-f-]{36}$/.test(masterHref)), masterHref);
  const masterId = masterHref.split("/").pop();
  result.master.name = (await masterLink.textContent())?.trim() ?? null;
  result.pages.mastersList = `${BASE}/masters`;
  result.pages.masterGantt = `${BASE}/masters/${masterId}`;
  result.pages.masterPopout = `${BASE}/masters/${masterId}/gantt`;
  result.master.id = masterId;

  await page.goto(result.pages.masterGantt, { waitUntil: "domcontentloaded" });
  await main(page)
    .locator("[data-gantt-variant='master']")
    .waitFor({ timeout: 60000 });
  await main(page).getByTestId("gantt-open-popout").waitFor({ timeout: 15000 });
  await shot(page, "master-gantt");

  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("gantt-open-popout").click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  await popup
    .locator("[data-gantt-variant='master-popout']")
    .first()
    .waitFor({ timeout: 30000 });
  await popup
    .locator("[data-testid='gantt-chart-pane']")
    .first()
    .waitFor({ timeout: 30000 });

  const popHeader = await popoutChrome(popup);
  check("master pop-out path", popHeader.url === `/masters/${masterId}/gantt`, popHeader.url);
  check("master-popout variant", popHeader.variant === "master-popout", popHeader.variant);
  check("master pop-out kind", popHeader.kind === "master", popHeader.kind);
  check("no sidebar", popHeader.sidebar === false);
  check("no top bar", popHeader.topbar === false);
  check("no KPI strip", popHeader.kpi === false);
  check("no zoom toolbar", popHeader.zoom === false);
  check("bare pop-out shell", popHeader.shell === true);
  check("chart only (no table)", popHeader.table === false);
  check("chart pane present", popHeader.chart === true);
  check("no splitter", popHeader.handle === false);
  check("no open button on pop-out", popHeader.open === false);
  result.master.popout = popHeader;
  await shot(popup, "master-popout-clean");

  const docked = await waitDocked(page);
  check("master docks chart", docked.chart === false);
  check("master docks splitter", docked.handle === false);
  check("master docks KPI", docked.kpi === false);
  check("master docks zoom", docked.zoom === false);
  check("master docks Today", docked.today === false);
  check("master docks horizon", docked.horizon === false);
  check("master docks Edit members", docked.editMembers === false);
  check("master keeps table", docked.table === true);
  check("master keeps Expand all", docked.expand === true);
  check("master keeps Collapse all", docked.collapse === true);
  check("master keeps WBS level 2", docked.wbs === true);
  check("master keeps Open Gantt", docked.open === true);
  result.master.docked = docked;
  await shot(page, "master-tasks-only");

  const popRows = popup
    .locator("[data-gantt-variant='master-popout']")
    .first()
    .locator('[data-testid^="gantt-row-"]');
  const rowsAtOpen = await popRows.count();
  await page.getByRole("button", { name: "Collapse all" }).first().click();
  const collapseDeadline = Date.now() + 8000;
  let rowsAfterCollapse = rowsAtOpen;
  while (Date.now() < collapseDeadline) {
    rowsAfterCollapse = await popRows.count();
    if (rowsAfterCollapse < rowsAtOpen) break;
    await page.waitForTimeout(150);
  }
  check(
    "master collapse all syncs pop-out",
    rowsAfterCollapse < rowsAtOpen,
    `${rowsAtOpen} → ${rowsAfterCollapse}`
  );
  result.master.collapseAll = { from: rowsAtOpen, to: rowsAfterCollapse };

  await page.getByRole("button", { name: "WBS level 2" }).first().click();
  const wbsDeadline = Date.now() + 8000;
  let rowsAfterWbs = rowsAfterCollapse;
  while (Date.now() < wbsDeadline) {
    rowsAfterWbs = await popRows.count();
    if (rowsAfterWbs > rowsAfterCollapse) break;
    await page.waitForTimeout(150);
  }
  check(
    "master WBS 2 syncs pop-out",
    rowsAfterWbs > rowsAfterCollapse,
    `${rowsAfterCollapse} → ${rowsAfterWbs}`
  );
  result.master.wbs2 = { from: rowsAfterCollapse, to: rowsAfterWbs };

  await page.getByRole("button", { name: "Expand all" }).first().click();
  const expandDeadline = Date.now() + 8000;
  let rowsAfterExpand = rowsAfterWbs;
  while (Date.now() < expandDeadline) {
    rowsAfterExpand = await popRows.count();
    if (rowsAfterExpand > rowsAfterWbs) break;
    await page.waitForTimeout(150);
  }
  check(
    "master expand all syncs pop-out",
    rowsAfterExpand > rowsAfterWbs || rowsAfterExpand === rowsAtOpen,
    `${rowsAfterWbs} → ${rowsAfterExpand}`
  );
  result.master.expandAll = { from: rowsAfterWbs, to: rowsAfterExpand };
  await shot(popup, "master-popout-expand");

  const tableTitle = page
    .locator("[data-testid='gantt-table-pane']")
    .first()
    .getByRole("button", { name: "Mobilisation", exact: true });
  await tableTitle.click();
  await page.locator('[data-gantt-selected="true"]').first().waitFor({
    timeout: 5000,
  });
  await popup.locator('[data-gantt-selected="true"]').first().waitFor({
    timeout: 8000,
  });
  const popSelected = await popup.locator('[data-gantt-selected="true"]').count();
  check("master select highlights pop-out", popSelected >= 1, String(popSelected));
  result.master.mainToPopout = popSelected;
  await shot(page, "master-sync-main");
  await shot(popup, "master-sync-popout");

  const popBar = popup
    .locator("[data-gantt-variant='master-popout']")
    .first()
    .locator('[data-testid^="gantt-row-"] [role="button"]')
    .first();
  await popBar.click({ force: true });
  await page.waitForTimeout(500);
  const mainSelected = await page.locator('[data-gantt-selected="true"]').count();
  check("master pop-out click selects main", mainSelected >= 1, String(mainSelected));
  result.master.popoutToMain = mainSelected;

  const again = page.waitForEvent("popup", { timeout: 2500 }).then(
    () => "new",
    () => "none"
  );
  await page.getByTestId("gantt-open-popout").click();
  const second = await again;
  check("master reuses pop-out window", second === "none", second);
  result.master.reuseWindow = second;

  await popup.close();
  const restoreDeadline = Date.now() + 8000;
  let restored = false;
  while (Date.now() < restoreDeadline) {
    const chrome = await dockedChrome(page);
    const dockedAttr = await page.locator('[data-gantt-docked="true"]').count();
    if (chrome.chart && chrome.kpi && dockedAttr === 0) {
      restored = true;
      break;
    }
    await page.waitForTimeout(150);
  }
  check("closing master pop-out restores Gantt", restored);
  result.master.restored = restored;
  await shot(page, "master-gantt-restored");

  result.pages.projectSchedule = `${BASE}/projects/${PRJ007}/schedule`;
  result.pages.projectPopout = `${BASE}/projects/${PRJ007}/schedule/gantt`;
  await page.goto(result.pages.projectSchedule, {
    waitUntil: "domcontentloaded",
  });
  await main(page)
    .locator("[data-gantt-variant='schedule']")
    .waitFor({ timeout: 60000 });
  await main(page).getByTestId("gantt-open-popout").waitFor({ timeout: 15000 });
  await shot(page, "schedule-gantt");

  const schedPopupPromise = page.waitForEvent("popup");
  await main(page).getByTestId("gantt-open-popout").click();
  const schedPopup = await schedPopupPromise;
  await schedPopup.waitForLoadState("domcontentloaded");
  await schedPopup
    .locator("[data-gantt-variant='popout']")
    .first()
    .waitFor({ timeout: 30000 });
  const schedPop = await popoutChrome(schedPopup);
  check("schedule pop-out path", schedPop.url.endsWith("/schedule/gantt"), schedPop.url);
  check("schedule popout variant", schedPop.variant === "popout", schedPop.variant);
  check("schedule pop-out kind", schedPop.kind === "project", schedPop.kind);
  check("schedule no sidebar", schedPop.sidebar === false);
  check("schedule chart only", schedPop.table === false && schedPop.chart === true);
  check("schedule shell", schedPop.shell === true);
  result.schedule.popout = schedPop;
  await shot(schedPopup, "schedule-popout-clean");

  const schedDocked = await waitDocked(page);
  check("schedule docks chart", schedDocked.chart === false);
  check("schedule keeps table", schedDocked.table === true);
  result.schedule.docked = schedDocked;
  await shot(page, "schedule-tasks-only");
  await schedPopup.close();

  const schedRestoreDeadline = Date.now() + 8000;
  let schedRestored = false;
  while (Date.now() < schedRestoreDeadline) {
    const chrome = await dockedChrome(page);
    const dockedAttr = await page.locator('[data-gantt-docked="true"]').count();
    if (chrome.chart && chrome.kpi && dockedAttr === 0) {
      schedRestored = true;
      break;
    }
    await page.waitForTimeout(150);
  }
  check("closing schedule pop-out restores Gantt", schedRestored);
  result.schedule.restored = schedRestored;
  await shot(page, "schedule-gantt-restored");

  result.ok = true;
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await page.screenshot({
      path: path.join(OUT, "error.png"),
      fullPage: false,
    });
    result.shots.error = path.join(OUT, "error.png");
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
