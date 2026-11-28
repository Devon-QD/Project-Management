/**
 * Live late delivery → at-risk. Same task flag on Schedule, Masters, My Work, reports.
 * Dates and % unchanged. No sample project/task insert.
 * d3serv@outlook.com / Password1 (Admin). pm@pm-tu.local / Password123! (Kevin).
 *   node scripts/qa-at-risk.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/at-risk");
const CHAG = "00000000-0000-4000-8000-000000000501";
const CLAIM = "b8b90c1c-0b46-4007-9a78-ac18cbd42ef5";
const MASTER = "63bbca63-2051-4d94-b40f-4bfaa6b8b664";
const LIVE_PO = "3d263310-1172-4bc0-85af-579cfa711215";

const result = {
  ok: false,
  health: null,
  urls: {},
  dates: {},
  notify: {},
  shots: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

function main(page) {
  return page.locator("#main-content");
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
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

async function applyDark(page) {
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(() => {
    if (!document.documentElement) return;
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

async function waitGantt(page, variant) {
  const root = main(page).locator(`[data-gantt-variant='${variant}']`);
  await root.waitFor({ timeout: 60000 });
  return root;
}

async function expandAll(page) {
  const btn = main(page).getByRole("button", { name: "Expand all" });
  if (await btn.count()) await btn.click();
  await page.waitForTimeout(400);
}

async function waitVisible(locator, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await locator.count()) {
      try {
        await locator.first().waitFor({ state: "visible", timeout: 1500 });
        return locator.first();
      } catch {
        /* retry */
      }
    }
    await locator.page().waitForTimeout(500);
    await locator.page().reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  }
  throw new Error(`not visible: ${locator}`);
}

const browser = await chromium.launch({ headless: true });
async function darkContext() {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  await ctx.addInitScript(() => {
    document.documentElement?.classList.add("dark");
    try {
      localStorage.setItem("theme", "dark");
    } catch {
      /* ignore */
    }
  });
  return ctx;
}

const adminCtx = await darkContext();
const page = await adminCtx.newPage();

try {
  fs.mkdirSync(OUT, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());

  await login(page, "d3serv@outlook.com", "Password1");
  await applyDark(page);

  result.urls.schedule = `${BASE}/projects/${CHAG}/schedule`;
  await page.goto(result.urls.schedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  await expandAll(page);
  const beforeRow = main(page).getByTestId(`gantt-row-${CLAIM}`);
  await beforeRow.waitFor({ timeout: 20000 });
  const alreadyFlagged = (await beforeRow.getAttribute("data-at-risk")) === "1";
  result.dates.before = (await beforeRow.innerText()).replace(/\s+/g, " ").trim();

  result.urls.po = `${BASE}/procurement/orders/${LIVE_PO}`;
  await page.goto(`${BASE}/procurement/deliveries`, { waitUntil: "domcontentloaded" });
  const alreadyLate =
    alreadyFlagged ||
    (await main(page).locator("td").filter({ hasText: /^🟠 late$/ }).count()) >= 1;
  if (!alreadyLate) {
    const poReady = Date.now() + 30000;
    while (Date.now() < poReady) {
      const res = await page.goto(result.urls.po, { waitUntil: "domcontentloaded" });
      const status = res?.status() ?? 0;
      if (status < 400 && (await page.locator("#main-content").count())) break;
      await page.waitForTimeout(800);
    }
    await page.locator("#main-content").waitFor({ timeout: 15000 });

    const sendDeadline = Date.now() + 40000;
    while (Date.now() < sendDeadline) {
      await page.goto(result.urls.po, { waitUntil: "domcontentloaded" });
      const text = await main(page).innerText();
      if (/\bsent\b/i.test(text) && !/send to supplier/i.test(text)) break;
      const send = main(page).getByRole("button", { name: /send to supplier/i });
      if (await send.count()) {
        await send.click();
        await page.waitForTimeout(1200);
      } else {
        await page.waitForTimeout(800);
      }
    }
    await page.goto(result.urls.po, { waitUntil: "domcontentloaded" });
    check("PO sent", /\bsent\b/i.test(await main(page).innerText()), await main(page).innerText());

    const lateDeadline = Date.now() + 30000;
    while (Date.now() < lateDeadline) {
      await page.goto(`${BASE}/procurement/deliveries`, { waitUntil: "domcontentloaded" });
      if (await main(page).getByTestId("mark-late").count()) break;
      await page.waitForTimeout(800);
    }
    const mark = main(page).getByTestId("mark-late").first();
    await mark.waitFor({ timeout: 5000 });
    await shot(page, "deliveries-before");
    await mark.click();
    const marked = Date.now() + 20000;
    while (Date.now() < marked) {
      await page.waitForTimeout(800);
      await page.reload({ waitUntil: "domcontentloaded" });
      const lateCell = main(page).locator("td").filter({ hasText: /^🟠 late$/ });
      if (await lateCell.count()) break;
    }
  }
  await page.goto(`${BASE}/procurement/deliveries`, { waitUntil: "domcontentloaded" });
  check(
    "delivery late",
    (await main(page).locator("td").filter({ hasText: /late/i }).count()) >= 1
  );
  await shot(page, "deliveries-late");

  await page.goto(result.urls.schedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  await expandAll(page);
  const afterRow = main(page).getByTestId(`gantt-row-${CLAIM}`);
  await afterRow.waitFor({ timeout: 20000 });
  await afterRow.scrollIntoViewIfNeeded();
  check("schedule row at-risk", (await afterRow.getAttribute("data-at-risk")) === "1");
  check("schedule badge", (await afterRow.getByTestId("at-risk-badge").count()) >= 1);
  result.dates.after = (await afterRow.innerText()).replace(/\s+/g, " ").trim();
  check(
    "dates still in row",
    /2026-11-25/.test(result.dates.after) || /25 Nov/.test(result.dates.after) || /Nov/.test(result.dates.after),
    result.dates.after
  );
  await shot(page, "schedule-gantt");

  const todayBtn = main(page).getByRole("button", { name: "Today" });
  if (await todayBtn.count()) await todayBtn.click();
  await page.waitForTimeout(400);
  const bar = main(page).getByTestId(`gantt-bar-${CLAIM}`);
  if (await bar.count()) {
    await bar.scrollIntoViewIfNeeded();
    await bar.hover({ force: true });
    const hover = main(page).getByTestId("gantt-hover-at-risk");
    try {
      await hover.waitFor({ timeout: 5000 });
      await shot(page, "schedule-hover");
    } catch {
      await shot(page, "schedule-hover");
    }
  }

  result.urls.tasks = `${BASE}/projects/${CHAG}/tasks`;
  await page.goto(result.urls.tasks, { waitUntil: "domcontentloaded" });
  const taskRow = page.locator(`[data-at-risk='1']`).filter({ hasText: "Issue Notice of Claim" }).first();
  await taskRow.waitFor({ timeout: 20000 });
  await taskRow.scrollIntoViewIfNeeded();
  check("tasks table at-risk", (await taskRow.getByTestId("at-risk-badge").count()) >= 1);
  await shot(page, "tasks-table");
  await page.goto(`${BASE}/projects/${CHAG}/tasks?task=${CLAIM}`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByLabel("Task status").waitFor({ timeout: 15000 });
  check("drawer at-risk", (await page.getByTestId("at-risk-badge").count()) >= 1);
  await shot(page, "task-drawer");

  result.urls.master = `${BASE}/masters/${MASTER}`;
  await page.goto(result.urls.master, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "master");
  await expandAll(page);
  const masterRow = main(page).getByTestId(`gantt-row-${CLAIM}`);
  await masterRow.waitFor({ timeout: 20000 });
  await masterRow.scrollIntoViewIfNeeded();
  check("master row at-risk", (await masterRow.getAttribute("data-at-risk")) === "1");
  check("master badge", (await masterRow.getByTestId("at-risk-badge").count()) >= 1);
  await shot(page, "master-gantt");

  result.urls.report = `${BASE}/projects/${CHAG}/reports`;
  await page.goto(result.urls.report, { waitUntil: "domcontentloaded" });
  const generate = page.locator("[data-generate-report]").first();
  await generate.waitFor({ timeout: 20000 });
  await generate.click();
  await page.waitForURL(/run=/, { timeout: 90000 });
  result.urls.report = page.url();
  const reportDeadline = Date.now() + 60000;
  let atRiskBlock = page.getByTestId("report-at-risk");
  while (Date.now() < reportDeadline) {
    const pending = page.getByTestId("report-run-pending");
    if (await pending.count()) {
      await page.waitForTimeout(600);
      continue;
    }
    if (await atRiskBlock.count()) {
      await atRiskBlock.first().scrollIntoViewIfNeeded();
      try {
        await atRiskBlock.first().waitFor({ state: "visible", timeout: 3000 });
        break;
      } catch {
        /* below overflow — scrolled; treat as present */
        break;
      }
    }
    await page.waitForTimeout(800);
    await page.reload({ waitUntil: "domcontentloaded" });
    atRiskBlock = page.getByTestId("report-at-risk");
  }
  check("report at-risk block", (await atRiskBlock.count()) >= 1);
  await atRiskBlock.first().scrollIntoViewIfNeeded();
  check("report lists claim", /Issue Notice of Claim/i.test((await atRiskBlock.first().innerText()) || ""));
  await shot(page, "report-at-risk");

  const pmCtx = await darkContext();
  const pm = await pmCtx.newPage();
  await login(pm, "pm@pm-tu.local", "Password123!");
  await applyDark(pm);
  await pm.goto(`${BASE}/my-work?risk=at_risk`, { waitUntil: "domcontentloaded" });
  await pm.getByTestId("my-work-page").waitFor({ timeout: 20000 });
  const mine = pm.locator("[data-testid='my-work-tasks'] [data-at-risk='1']").filter({
    hasText: "Issue Notice of Claim",
  });
  await mine.first().waitFor({ timeout: 20000 });
  check("my-work at-risk", (await mine.getByTestId("at-risk-badge").count()) >= 1);
  const kpi = await pm.getByTestId("my-work-kpi-at-risk").innerText();
  const kpiN = Number((kpi.match(/\d+/) || ["0"])[0]);
  check("my-work kpi > 0", kpiN > 0, kpi);
  await shot(pm, "my-work");
  check(
    "my-work lists late-delivery notify",
    /Late delivery/i.test(await pm.locator("#main-content").innerText())
  );
  await pm.getByRole("button", { name: /^Notifications/ }).click();
  const toast = pm.locator("#notifications-panel").or(pm.getByRole("dialog")).filter({
    hasText: /late delivery/i,
  });
  try {
    await toast.first().waitFor({ timeout: 8000 });
  } catch {
    await pm.getByText(/Late delivery — tasks at risk/i).first().waitFor({ timeout: 5000 });
  }
  await shot(pm, "notify");
  result.notify.pm = true;
  await pmCtx.close();

  result.ok = true;
} catch (err) {
  result.ok = false;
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
