/**
 * Live Adventure Housing: splitter + second-screen Gantt pop-out.
 * No sample insert. d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-gantt-popout.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/gantt-popout");
const PRJ007 = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const DISPLAY = "Adventure Housing Development";

const result = {
  ok: false,
  health: null,
  split: {},
  popout: {},
  sync: {},
  shots: {},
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
  await page
    .getByRole("button", { name: /Contract Award/i })
    .first()
    .waitFor({ timeout: 60000 });

  const headerName = await page
    .locator("[data-slot='page-header-name']")
    .textContent();
  check("Adventure Housing header", headerName?.trim() === DISPLAY, headerName);

  const board = page.locator("[data-gantt-board]").first();
  await board.waitFor({ timeout: 15000 });
  await board.scrollIntoViewIfNeeded();
  const handle = page.getByTestId("gantt-split-handle").first();
  await handle.waitFor({ timeout: 15000 });
  const splitBefore = Number(await board.getAttribute("data-gantt-split"));
  const radius = await handle.evaluate(
    (el) => getComputedStyle(el).borderRadius
  );
  check("square handle", radius === "0px" || radius === "0", radius);
  check(
    "default split ~40%",
    Math.abs(splitBefore - 0.4) < 0.05,
    String(splitBefore)
  );
  result.split.default = splitBefore;
  result.split.radius = radius;

  await page.screenshot({
    path: path.join(OUT, "schedule-split-default.png"),
    fullPage: false,
  });
  result.shots.default = path.join(OUT, "schedule-split-default.png");

  const box = await handle.boundingBox();
  check("handle box", Boolean(box));
  await page.mouse.move(box.x + box.width / 2, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x - 220, box.y + 80, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const splitDragged = Number(await board.getAttribute("data-gantt-split"));
  check(
    "drag left = more chart",
    splitDragged < splitBefore - 0.04,
    `${splitBefore} → ${splitDragged}`
  );
  result.split.dragged = splitDragged;

  const stored = await page.evaluate(
    (id) => localStorage.getItem(`pm-tu:gantt-split:${id}`),
    PRJ007
  );
  check(
    "persist split",
    Math.abs(Number(stored) - splitDragged) < 0.02,
    stored
  );
  result.split.stored = stored;

  await page.screenshot({
    path: path.join(OUT, "schedule-split-dragged.png"),
    fullPage: false,
  });
  result.shots.dragged = path.join(OUT, "schedule-split-dragged.png");

  await handle.dblclick();
  await page.waitForTimeout(150);
  const splitReset = Number(await board.getAttribute("data-gantt-split"));
  check(
    "double-click resets ~40/60",
    Math.abs(splitReset - 0.4) < 0.02,
    String(splitReset)
  );
  result.split.reset = splitReset;

  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("gantt-open-popout").click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  await popup
    .locator("[data-gantt-variant='popout']")
    .first()
    .waitFor({ timeout: 30000 });
  await popup
    .locator("[data-testid='gantt-chart-pane']")
    .first()
    .waitFor({ timeout: 30000 });

  const popHeader = await popup.evaluate(() => ({
    name:
      document
        .querySelector("[data-slot='page-header-name']")
        ?.textContent?.trim() ?? null,
    section:
      document
        .querySelector("[data-slot='project-section']")
        ?.textContent?.trim() ?? null,
    sidebar: Boolean(
      document.querySelector(".pm-sidebar-dock, [data-slot='sidebar']")
    ),
    topbar: Boolean(document.querySelector("[data-slot='top-bar']")),
    kpi: Boolean(
      document.querySelector("[data-testid='gantt-overall-progress']")
    ),
    calendars: Boolean(
      document.querySelector('input[aria-label="Standard Sat"]')
    ),
    zoom: Boolean(document.querySelector('[aria-label="Zoom"]')),
    shell: Boolean(document.querySelector("[data-gantt-popout-shell]")),
    table: Boolean(document.querySelector("[data-testid='gantt-table-pane']")),
    chart: Boolean(document.querySelector("[data-testid='gantt-chart-pane']")),
    handle: Boolean(
      document.querySelector("[data-testid='gantt-split-handle']")
    ),
  }));
  check(
    "no compact header",
    popHeader.name == null && popHeader.section == null,
    JSON.stringify(popHeader)
  );
  check("no sidebar", popHeader.sidebar === false);
  check("no top bar", popHeader.topbar === false);
  check("no KPI strip", popHeader.kpi === false);
  check("no calendars", popHeader.calendars === false);
  check("no zoom toolbar", popHeader.zoom === false);
  check("bare pop-out shell", popHeader.shell === true);
  check("chart only (no table)", popHeader.table === false);
  check("chart pane present", popHeader.chart === true);
  check("no splitter on pop-out", popHeader.handle === false);
  result.popout = popHeader;

  await popup.screenshot({
    path: path.join(OUT, "popout-clean.png"),
    fullPage: false,
  });
  result.shots.popout = path.join(OUT, "popout-clean.png");
  await popup.waitForTimeout(400);

  await page.locator('[data-gantt-docked="true"]').first().waitFor({
    timeout: 8000,
  });
  const dockedChart = await page.getByTestId("gantt-chart-pane").count();
  const dockedHandle = await page.getByTestId("gantt-split-handle").count();
  const dockedTable = await page.getByTestId("gantt-table-pane").count();
  check("main docks to tasks-only", dockedChart === 0, String(dockedChart));
  check(
    "splitter hidden while docked",
    dockedHandle === 0,
    String(dockedHandle)
  );
  check("task table stays on main", dockedTable >= 1, String(dockedTable));
  result.sync.dockedChart = dockedChart;
  result.sync.dockedHandle = dockedHandle;

  const dockedDeadline = Date.now() + 8000;
  let dockedChrome = null;
  while (Date.now() < dockedDeadline) {
    dockedChrome = await page.evaluate(() => ({
      kpi: Boolean(
        document.querySelector("[data-testid='gantt-overall-progress']")
      ),
      overalloc: Boolean(document.querySelector("[data-overalloc-heatmap]")),
      calendars: Boolean(
        document.querySelector("[data-msp-editors], [data-msp-import]")
      ),
      zoom: Boolean(document.querySelector('[aria-label="Zoom"]')),
      today: Boolean(
        [...document.querySelectorAll("button")].some(
          (b) => b.textContent?.trim() === "Today"
        )
      ),
      deps: Boolean(
        [...document.querySelectorAll("label")].some((l) =>
          l.textContent?.includes("Dependencies")
        )
      ),
      baseline: Boolean(
        [...document.querySelectorAll("button")].some((b) =>
          b.textContent?.includes("Save baseline")
        )
      ),
      expand: Boolean(
        [...document.querySelectorAll("button")].some(
          (b) => b.textContent?.trim() === "Expand all"
        )
      ),
      collapse: Boolean(
        [...document.querySelectorAll("button")].some(
          (b) => b.textContent?.trim() === "Collapse all"
        )
      ),
      wbs: Boolean(
        [...document.querySelectorAll("button")].some((b) =>
          b.textContent?.includes("WBS level 2")
        )
      ),
      open: Boolean(
        document.querySelector("[data-testid='gantt-open-popout']")
      ),
    }));
    if (
      !dockedChrome.kpi &&
      !dockedChrome.overalloc &&
      !dockedChrome.calendars &&
      !dockedChrome.zoom &&
      !dockedChrome.today &&
      !dockedChrome.deps &&
      !dockedChrome.baseline &&
      dockedChrome.expand &&
      dockedChrome.collapse &&
      dockedChrome.wbs &&
      dockedChrome.open
    ) {
      break;
    }
    await page.waitForTimeout(150);
  }
  check("docked hides KPI", !dockedChrome.kpi);
  check("docked hides overallocation", !dockedChrome.overalloc);
  check("docked hides calendars/import", !dockedChrome.calendars);
  check("docked hides zoom", !dockedChrome.zoom);
  check("docked hides Today", !dockedChrome.today);
  check("docked hides Dependencies", !dockedChrome.deps);
  check("docked hides Save baseline", !dockedChrome.baseline);
  check("docked keeps Expand all", dockedChrome.expand);
  check("docked keeps Collapse all", dockedChrome.collapse);
  check("docked keeps WBS level 2", dockedChrome.wbs);
  check("docked keeps Open Gantt", dockedChrome.open);
  result.sync.dockedChrome = dockedChrome;

  await page.screenshot({
    path: path.join(OUT, "main-tasks-only.png"),
    fullPage: false,
  });
  result.shots.mainTasksOnly = path.join(OUT, "main-tasks-only.png");

  const popRows = popup
    .locator("[data-gantt-variant='popout']")
    .first()
    .locator('[data-testid^="gantt-row-"]');
  const rowsBeforeExpand = await popRows.count();
  await page.getByRole("button", { name: "Expand all" }).first().click();
  const expandDeadline = Date.now() + 8000;
  let rowsAfterExpand = rowsBeforeExpand;
  while (Date.now() < expandDeadline) {
    rowsAfterExpand = await popRows.count();
    if (rowsAfterExpand > rowsBeforeExpand) break;
    await page.waitForTimeout(150);
  }
  check(
    "expand all syncs pop-out rows",
    rowsAfterExpand > rowsBeforeExpand,
    `${rowsBeforeExpand} → ${rowsAfterExpand}`
  );
  result.sync.expandAll = { from: rowsBeforeExpand, to: rowsAfterExpand };
  await popup.screenshot({
    path: path.join(OUT, "popout-expand-all.png"),
    fullPage: false,
  });
  result.shots.popoutExpandAll = path.join(OUT, "popout-expand-all.png");

  await page.getByRole("button", { name: "Collapse all" }).first().click();
  const collapseDeadline = Date.now() + 8000;
  let rowsAfterCollapse = rowsAfterExpand;
  while (Date.now() < collapseDeadline) {
    rowsAfterCollapse = await popRows.count();
    if (rowsAfterCollapse < rowsAfterExpand) break;
    await page.waitForTimeout(150);
  }
  check(
    "collapse all syncs pop-out rows",
    rowsAfterCollapse < rowsAfterExpand,
    `${rowsAfterExpand} → ${rowsAfterCollapse}`
  );
  result.sync.collapseAll = { from: rowsAfterExpand, to: rowsAfterCollapse };

  await page.getByRole("button", { name: "WBS level 2" }).first().click();
  const wbsDeadline = Date.now() + 8000;
  let rowsAfterWbs = rowsAfterCollapse;
  while (Date.now() < wbsDeadline) {
    rowsAfterWbs = await popRows.count();
    if (rowsAfterWbs > rowsAfterCollapse) break;
    await page.waitForTimeout(150);
  }
  check(
    "WBS level 2 syncs pop-out rows",
    rowsAfterWbs > rowsAfterCollapse,
    `${rowsAfterCollapse} → ${rowsAfterWbs}`
  );
  result.sync.wbs2 = { from: rowsAfterCollapse, to: rowsAfterWbs };

  await page
    .locator("[data-testid='gantt-table-pane']")
    .first()
    .getByRole("button", { name: "Expand Preliminaries" })
    .click();
  const rowExpandDeadline = Date.now() + 8000;
  let rowsAfterToggle = rowsAfterWbs;
  while (Date.now() < rowExpandDeadline) {
    rowsAfterToggle = await popRows.count();
    if (rowsAfterToggle > rowsAfterWbs) break;
    await page.waitForTimeout(150);
  }
  check(
    "row expand syncs pop-out",
    rowsAfterToggle > rowsAfterWbs,
    `${rowsAfterWbs} → ${rowsAfterToggle}`
  );
  result.sync.rowExpand = { from: rowsAfterWbs, to: rowsAfterToggle };

  await page
    .locator("[data-testid='gantt-table-pane']")
    .first()
    .getByRole("button", { name: "Contract Award", exact: true })
    .click();
  await page.locator('[data-gantt-selected="true"]').first().waitFor({
    timeout: 5000,
  });
  await popup.locator('[data-gantt-selected="true"]').first().waitFor({
    timeout: 8000,
  });
  const popSelected = await popup
    .locator('[data-gantt-selected="true"]')
    .count();
  check(
    "main select highlights pop-out",
    popSelected >= 1,
    String(popSelected)
  );
  result.sync.mainToPopout = popSelected;

  await page.screenshot({
    path: path.join(OUT, "sync-main-selected.png"),
    fullPage: false,
  });
  result.shots.syncMain = path.join(OUT, "sync-main-selected.png");
  await popup.screenshot({
    path: path.join(OUT, "sync-popout-highlight.png"),
    fullPage: false,
  });
  result.shots.syncPopout = path.join(OUT, "sync-popout-highlight.png");

  const popBar = popup
    .locator("[data-gantt-variant='popout']")
    .first()
    .locator('[data-testid^="gantt-row-"] [role="button"]')
    .nth(1);
  await popBar.click({ force: true });
  await page.waitForTimeout(500);
  const mainSelected = await page
    .locator('[data-gantt-selected="true"]')
    .count();
  check("pop-out click selects main", mainSelected >= 1, String(mainSelected));
  result.sync.popoutToMain = mainSelected;

  const again = page.waitForEvent("popup", { timeout: 2500 }).then(
    () => "new",
    () => "none"
  );
  await page.getByTestId("gantt-open-popout").click();
  const second = await again;
  check("focus existing pop-out (no second window)", second === "none", second);
  result.sync.reuseWindow = second;

  await popup.close();
  const restoreDeadline = Date.now() + 8000;
  let restored = false;
  while (Date.now() < restoreDeadline) {
    const chart = await page.getByTestId("gantt-chart-pane").count();
    const docked = await page.locator('[data-gantt-docked="true"]').count();
    const kpi = await page.getByTestId("gantt-overall-progress").count();
    const calendars = await page.locator("[data-msp-import]").count();
    if (chart >= 1 && docked === 0 && kpi >= 1 && calendars >= 1) {
      restored = true;
      break;
    }
    await page.waitForTimeout(150);
  }
  check("closing pop-out restores Gantt pane", restored);
  result.sync.restored = restored;
  await page.screenshot({
    path: path.join(OUT, "main-gantt-restored.png"),
    fullPage: false,
  });
  result.shots.mainGanttRestored = path.join(OUT, "main-gantt-restored.png");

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
