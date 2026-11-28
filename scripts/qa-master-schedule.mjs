/**
 * Live master schedule: membership + read-only multi-project Gantt.
 * No sample insert. d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-master-schedule.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/master-schedule");
const ADVENTURE = "34e582f6-1f21-4895-887a-ecfc18c5d590";

const result = {
  ok: false,
  health: null,
  masters: {},
  shots: {},
  urls: {},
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

  await page.goto(`${BASE}/projects`, { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: /Adventure Housing/i }).first().waitFor({
    timeout: 30000,
  });
  const projectHrefs = await page.$$eval('a[href^="/projects/"]', (els) =>
    [...new Set(els.map((a) => a.getAttribute("href") || ""))]
      .filter((h) => /^\/projects\/[0-9a-f-]{36}$/.test(h))
  );
  const projectIds = projectHrefs.map((h) => h.split("/")[2]);
  check("live projects", projectIds.length >= 1, String(projectIds.length));
  const firstId = projectIds.includes(ADVENTURE) ? ADVENTURE : projectIds[0];
  const secondId = projectIds.find((id) => id !== firstId) ?? null;

  await page.goto(`${BASE}/masters`, { waitUntil: "domcontentloaded" });
  await main(page).getByTestId("masters-table").waitFor({ timeout: 20000 });
  const navMasters = page.locator('a[href="/masters"]');
  check("masters nav", (await navMasters.count()) > 0);
  await shot(page, "list");
  result.urls.list = `${BASE}/masters`;

  const name = "2026 Housing Programme";
  const existingA = main(page)
    .getByRole("link", { name, exact: true })
    .first();
  let masterId;
  if (await existingA.count()) {
    const href = await existingA.getAttribute("href");
    masterId = href.split("/").pop();
  } else {
    await page.getByRole("link", { name: "New master" }).click();
    const form = main(page).getByTestId("master-form");
    await form.waitFor({ timeout: 20000 });
    await form.getByTestId("master-name").fill(name);
    await form.getByTestId("master-description").fill(
      "Live member projects, no task copies."
    );
    await form.getByTestId(`master-project-${firstId}`).check();
    if (secondId) await form.getByTestId(`master-project-${secondId}`).check();
    const radius = await form.evaluate((el) => getComputedStyle(el).borderRadius);
    check("square form", radius === "0px" || radius === "0", radius);
    await shot(page, "create-form");
    await form.getByTestId("master-save").click();
    await page.waitForURL(/\/masters\/[0-9a-f-]+$/, { timeout: 30000 });
    masterId = new URL(page.url()).pathname.split("/")[2];
  }
  result.masters.a = masterId;
  result.urls.gantt = `${BASE}/masters/${masterId}`;
  await page.goto(result.urls.gantt, { waitUntil: "domcontentloaded" });

  await page.getByTestId("master-workspace-header").waitFor({ timeout: 20000 });
  const headerName = await page.locator("[data-slot='page-header-name']").textContent();
  check("compact name", headerName?.trim() === name, headerName);
  const section = await page.locator("[data-slot='master-section']").textContent();
  check("compact section", section?.trim() === "Gantt", section);
  const stackedTitle = await page.getByRole("heading", { name: /Schedule · Gantt/i }).count();
  check("no stacked schedule title", stackedTitle === 0);

  await main(page).locator("[data-gantt-variant='master']").waitFor({ timeout: 60000 });
  await main(page)
    .getByTestId(`gantt-group-project:${firstId}`)
    .waitFor({ timeout: 60000 });
  const overall = await main(page)
    .getByTestId("gantt-overall-progress")
    .getAttribute("data-progress");
  check("overall not na with members", overall !== "na", overall);
  await shot(page, "gantt-level2");
  const adventureGroup = main(page).getByTestId(`gantt-group-project:${ADVENTURE}`);
  if (await adventureGroup.count()) {
    await adventureGroup.scrollIntoViewIfNeeded();
    await shot(page, "gantt-adventure");
  }

  await main(page).getByRole("button", { name: "Expand all" }).click();
  await page.waitForTimeout(400);
  if (await adventureGroup.count()) {
    await adventureGroup.scrollIntoViewIfNeeded();
  }
  await shot(page, "gantt-expanded");

  const heatmap = await page.locator("[data-overalloc-heatmap]").count();
  check("no overallocation heatmap", heatmap === 0);
  const popout = await page.getByTestId("gantt-open-popout").count();
  check("pop-out on master", popout >= 1);
  const undo = await page.getByRole("button", { name: /^Undo$/i }).count();
  check("no undo on master", undo === 0);

  await page.goto(`${BASE}/masters`, { waitUntil: "domcontentloaded" });
  await main(page).getByTestId("masters-table").waitFor({ timeout: 20000 });
  const existingB = main(page)
    .getByRole("link", { name: "TURHCL portfolio", exact: true })
    .first();
  let masterB;
  if (await existingB.count()) {
    masterB = (await existingB.getAttribute("href")).split("/").pop();
  } else {
    await page.goto(`${BASE}/masters/new`, { waitUntil: "domcontentloaded" });
    const formB = main(page).getByTestId("master-form");
    await formB.waitFor({ timeout: 20000 });
    await formB.getByTestId("master-name").fill("TURHCL portfolio");
    await formB.getByTestId(`master-project-${firstId}`).check();
    await formB.getByTestId("master-save").click();
    await page.waitForURL(/\/masters\/[0-9a-f-]+$/, { timeout: 30000 });
    masterB = new URL(page.url()).pathname.split("/")[2];
  }
  check("second master", masterB !== masterId, masterB);
  result.masters.b = masterB;
  await page.goto(`${BASE}/masters/${masterB}`, { waitUntil: "domcontentloaded" });
  await main(page)
    .getByTestId(`gantt-group-project:${firstId}`)
    .waitFor({ timeout: 60000 });
  await shot(page, "second-master");

  await page.goto(`${BASE}/projects/${firstId}/schedule`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("[data-gantt-board]").first().waitFor({ timeout: 60000 });
  await shot(page, "project-schedule-intact");

  await page.goto(`${BASE}/masters/${masterId}/edit`, {
    waitUntil: "domcontentloaded",
  });
  const editForm = main(page).getByTestId("master-form");
  await editForm.waitFor({ timeout: 20000 });
  if (secondId) {
    await editForm.getByTestId(`master-project-${secondId}`).uncheck();
  }
  await shot(page, "edit-form");
  await editForm.getByTestId("master-save").click();
  await page.waitForURL(new RegExp(`/masters/${masterId}$`), { timeout: 30000 });
  await main(page)
    .getByTestId(`gantt-group-project:${firstId}`)
    .waitFor({ timeout: 60000 });
  if (secondId) {
    const removed = await main(page)
      .getByTestId(`gantt-group-project:${secondId}`)
      .count();
    check("removed member gone from gantt", removed === 0);
  }
  await shot(page, "after-remove-member");

  await page.goto(`${BASE}/masters/new`, { waitUntil: "domcontentloaded" });
  const emptyForm = main(page).getByTestId("master-form");
  await emptyForm.waitFor({ timeout: 20000 });
  const emptyName = `Empty programme ${Date.now()}`;
  await emptyForm.getByTestId("master-name").fill(emptyName);
  await emptyForm.getByTestId("master-save").click();
  await page.waitForURL(/\/masters\/[0-9a-f-]+$/, { timeout: 30000 });
  result.masters.empty = new URL(page.url()).pathname.split("/")[2];
  await main(page).getByTestId("master-workspace-header").waitFor({ timeout: 20000 });
  const emptyProgress = await main(page)
    .getByTestId("gantt-overall-progress")
    .getAttribute("data-progress");
  check("empty health na", emptyProgress === "na", emptyProgress);
  const emptyHealth = await main(page)
    .getByTestId("master-workspace-header")
    .textContent();
  check(
    "empty header no-data",
    /no data/i.test(emptyHealth || ""),
    emptyHealth
  );
  await shot(page, "empty-na");

  await page.goto(`${BASE}/masters`, { waitUntil: "domcontentloaded" });
  await main(page).getByTestId("masters-table").waitFor({ timeout: 20000 });
  const emptyRow = main(page).locator("tr", { hasText: emptyName });
  await emptyRow.getByTestId("master-row-menu").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete master" }).click();
  await emptyRow.waitFor({ state: "detached", timeout: 20000 });
  result.masters.emptyDeleted = true;

  await page.goto(`${BASE}/masters`, { waitUntil: "domcontentloaded" });
  await main(page).getByTestId("masters-table").waitFor({ timeout: 20000 });
  await shot(page, "list-populated");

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
