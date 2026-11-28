/**
 * Live 3-week lookahead: same tasks, Gantt filter/zoom, no copies.
 * d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-master-lookahead.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/master-lookahead");
const ADVENTURE = "34e582f6-1f21-4895-887a-ecfc18c5d590";

const result = {
  ok: false,
  health: null,
  urls: {},
  counts: {},
  field: {},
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

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

async function shotGantt(page, name) {
  const board = main(page).locator("[data-gantt-board]");
  if (await board.count()) {
    await board.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
  }
  await shot(page, name);
}

async function waitGantt(page, variant) {
  const root = main(page).locator(`[data-gantt-variant='${variant}']`);
  await root.waitFor({ timeout: 60000 });
  await main(page).getByTestId("gantt-horizon").waitFor({ timeout: 20000 });
  return root;
}

async function ganttState(page, variant) {
  const root = main(page).locator(`[data-gantt-variant='${variant}']`);
  const timeline = main(page).getByTestId("gantt-timeline");
  const days = Number(await timeline.getAttribute("data-gantt-days"));
  return {
    horizon: await root.getAttribute("data-gantt-horizon"),
    source: Number(await root.getAttribute("data-gantt-source-count")),
    view: Number(await root.getAttribute("data-gantt-view-count")),
    days,
    rowIds: await main(page).evaluate(() =>
      [...document.querySelectorAll("#main-content [data-testid^='gantt-row-']")].map(
        (el) => el.getAttribute("data-testid").replace("gantt-row-", "")
      )
    ),
  };
}

async function clickHorizon(page, which) {
  await main(page).getByTestId(`gantt-horizon-${which}`).click();
  await page.waitForTimeout(400);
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
  const named = main(page)
    .getByRole("link", { name: "2026 Housing Programme", exact: true })
    .first();
  let masterId;
  if (await named.count()) {
    masterId = (await named.getAttribute("href")).split("/").pop();
  } else {
    const masterHrefs = await page.$$eval('a[href^="/masters/"]', (els) =>
      [...new Set(els.map((a) => a.getAttribute("href") || ""))].filter((h) =>
        /^\/masters\/[0-9a-f-]{36}$/.test(h)
      )
    );
    if (masterHrefs.length) {
      masterId = masterHrefs[0].split("/")[2];
    } else {
      await page.goto(`${BASE}/projects`, { waitUntil: "domcontentloaded" });
      await page.getByRole("link", { name: /Adventure Housing/i }).first().waitFor({
        timeout: 30000,
      });
      const projectHrefs = await page.$$eval('a[href^="/projects/"]', (els) =>
        [...new Set(els.map((a) => a.getAttribute("href") || ""))]
          .filter((h) => /^\/projects\/[0-9a-f-]{36}$/.test(h))
      );
      const firstId = projectHrefs.map((h) => h.split("/")[2]).includes(ADVENTURE)
        ? ADVENTURE
        : projectHrefs[0].split("/")[2];
      await page.goto(`${BASE}/masters/new`, { waitUntil: "domcontentloaded" });
      const form = main(page).getByTestId("master-form");
      await form.waitFor({ timeout: 20000 });
      await form.getByTestId("master-name").fill("2026 Housing Programme");
      await form.getByTestId(`master-project-${firstId}`).check();
      await form.getByTestId("master-save").click();
      await page.waitForURL(/\/masters\/[0-9a-f-]+$/, { timeout: 30000 });
      masterId = new URL(page.url()).pathname.split("/")[2];
    }
  }
  result.urls.master = `${BASE}/masters/${masterId}`;
  await page.goto(result.urls.master, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "master");
  const masterFull = await ganttState(page, "master");
  check("master starts full", masterFull.horizon === "full", masterFull.horizon);
  check(
    "master full wider than 21 days",
    masterFull.days > 21,
    String(masterFull.days)
  );
  check(
    "master has live tasks",
    masterFull.source >= 1,
    String(masterFull.source)
  );
  check(
    "full view equals source",
    masterFull.view === masterFull.source,
    `${masterFull.view} vs ${masterFull.source}`
  );
  await shotGantt(page, "master-full");

  await clickHorizon(page, "lookahead");
  const masterAhead = await ganttState(page, "master");
  check(
    "master lookahead on",
    masterAhead.horizon === "lookahead",
    masterAhead.horizon
  );
  check("master lookahead 21 days", masterAhead.days === 21, String(masterAhead.days));
  check(
    "master source unchanged",
    masterAhead.source === masterFull.source,
    `${masterAhead.source} vs ${masterFull.source}`
  );
  check(
    "master view is a slice",
    masterAhead.view <= masterAhead.source,
    `${masterAhead.view} / ${masterAhead.source}`
  );
  const caption = await main(page).getByTestId("gantt-horizon-caption").textContent();
  check("caption 21 days", /next 21 days/i.test(caption || ""), caption);
  const dayZoom = await main(page)
    .locator('[aria-label="Zoom"] button[aria-pressed="true"]')
    .textContent();
  check("lookahead uses day zoom", /day/i.test(dayZoom || ""), dayZoom);
  await shotGantt(page, "master-lookahead");

  const aheadRowDates = await main(page).evaluate(() => {
    const rows = [...document.querySelectorAll("#main-content [data-testid^='gantt-row-']")];
    return rows.slice(0, 8).map((el) => {
      const cells = el.querySelectorAll("span, div");
      return {
        id: el.getAttribute("data-testid").replace("gantt-row-", ""),
        text: el.innerText,
      };
    });
  });
  result.counts.master = { full: masterFull, lookahead: masterAhead, sample: aheadRowDates };

  await clickHorizon(page, "full");
  const masterRestored = await ganttState(page, "master");
  check(
    "master restored full",
    masterRestored.horizon === "full",
    masterRestored.horizon
  );
  check(
    "master restored source",
    masterRestored.source === masterFull.source,
    String(masterRestored.source)
  );
  check(
    "master restored view",
    masterRestored.view === masterFull.source,
    String(masterRestored.view)
  );
  await shotGantt(page, "master-full-restored");

  result.urls.schedule = `${BASE}/projects/${ADVENTURE}/schedule`;
  await page.goto(result.urls.schedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  const schedFull = await ganttState(page, "schedule");
  check("schedule starts full", schedFull.horizon === "full", schedFull.horizon);
  check(
    "schedule live tasks",
    schedFull.source >= 1,
    String(schedFull.source)
  );
  check(
    "schedule full wider than 21",
    schedFull.days > 21,
    String(schedFull.days)
  );
  await shotGantt(page, "schedule-full");

  const firstRow = await main(page)
    .locator("[data-testid^='gantt-row-']")
    .first()
    .innerText();

  await clickHorizon(page, "lookahead");
  const schedAhead = await ganttState(page, "schedule");
  check(
    "schedule lookahead on",
    schedAhead.horizon === "lookahead",
    schedAhead.horizon
  );
  check("schedule 21 days", schedAhead.days === 21, String(schedAhead.days));
  check(
    "schedule source unchanged (no copy)",
    schedAhead.source === schedFull.source,
    `${schedAhead.source} vs ${schedFull.source}`
  );
  check(
    "schedule view is a slice",
    schedAhead.view <= schedAhead.source,
    `${schedAhead.view} / ${schedAhead.source}`
  );
  await shotGantt(page, "schedule-lookahead");
  result.counts.schedule = { full: schedFull, lookahead: schedAhead };

  result.urls.field = `${BASE}/projects/${ADVENTURE}/field/calendar`;
  await page.goto(result.urls.field, { waitUntil: "domcontentloaded" });
  await main(page).getByTestId("field-lookahead").waitFor({ timeout: 20000 });
  const windowText = await main(page)
    .getByTestId("field-lookahead-window")
    .textContent();
  check("field window", /\d{4}-\d{2}-\d{2}/.test(windowText || ""), windowText);
  const fieldIds = [
    ...new Set(
      await main(page).evaluate(() =>
        [...document.querySelectorAll("[data-testid^='lookahead-task-']")].map(
          (el) => el.getAttribute("data-testid").replace("lookahead-task-", "")
        )
      )
    ),
  ];
  result.field = { window: windowText?.trim(), ids: fieldIds, count: fieldIds.length };
  await shot(page, "field-lookahead");

  const missing = fieldIds.filter((id) => !schedAhead.rowIds.includes(id));
  check(
    "field leaves are on schedule lookahead gantt",
    missing.length === 0,
    missing.slice(0, 8).join(",")
  );

  await page.goto(result.urls.schedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  await clickHorizon(page, "full");
  const schedRestored = await ganttState(page, "schedule");
  check(
    "schedule restored source",
    schedRestored.source === schedFull.source,
    String(schedRestored.source)
  );
  const firstRowAgain = await main(page)
    .locator("[data-testid^='gantt-row-']")
    .first()
    .innerText();
  check(
    "first row dates unchanged after toggle",
    firstRowAgain === firstRow,
    `${firstRow} → ${firstRowAgain}`
  );
  await shotGantt(page, "schedule-full-restored");

  const radius = await main(page)
    .locator("[data-gantt-variant='schedule']")
    .evaluate((el) => getComputedStyle(el).borderRadius);
  check("square gantt", radius === "0px" || radius === "0", radius);

  result.urls.lanMaster = result.urls.master.replace(
    "127.0.0.1",
    "10.1.5.37"
  );
  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack || err));
  try {
    await shot(page, "error");
  } catch {
    /* ignore */
  }
} finally {
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
  if (!result.ok) {
    console.error(JSON.stringify(result, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(result, null, 2));
}
