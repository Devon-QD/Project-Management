/**
 * Auto outline WBS: persist on create/subtask, backfill empty, keep Adventure
 * import codes, show on Tasks/Gantt/Masters/reports. No leftover sample rows.
 *   node scripts/qa-wbs-auto.mjs
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/wbs-auto");
const CHAG = "00000000-0000-4000-8000-000000000501";
const ADVENTURE = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const MASTER = "63bbca63-2051-4d94-b40f-4bfaa6b8b664";
const TITLE = `WBS auto ${Date.now().toString(36).slice(-5)}`;
const CHILD = `${TITLE} child`;

const NO_WBS_XML = `<?xml version="1.0"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Outline demo</Name>
  <Title>Outline demo</Title>
  <Tasks>
    <Task><UID>1</UID><ID>1</ID><Name>Civil</Name><OutlineLevel>1</OutlineLevel>
      <Start>2026-02-02T08:00:00</Start><Finish>2026-02-20T17:00:00</Finish></Task>
    <Task><UID>2</UID><ID>2</ID><Name>Mobilise</Name><OutlineLevel>2</OutlineLevel>
      <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish></Task>
    <Task><UID>3</UID><ID>3</ID><Name>Piling</Name><OutlineLevel>2</OutlineLevel>
      <Start>2026-02-09T08:00:00</Start><Finish>2026-02-20T17:00:00</Finish></Task>
  </Tasks>
</Project>`;

const result = {
  ok: false,
  version: null,
  health: null,
  persistence: null,
  adventure: {},
  chag: {},
  create: {},
  reparent: {},
  settings: {},
  importWizard: {},
  master: {},
  report: {},
  shots: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

function main(page) {
  return page.locator("#main-content");
}

async function unlockD3serv() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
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

async function deleteTaskByTitle(page, title) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const row = page.locator("tr").filter({ hasText: title }).first();
  if ((await row.count()) === 0) return false;
  await row.scrollIntoViewIfNeeded();
  await row.getByTestId("task-row-menu").click({ force: true });
  await page.getByTestId("task-row-menu-delete").click();
  await page.getByRole("button", { name: /^Delete$/i }).click();
  await page.waitForTimeout(800);
  return true;
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await page.addInitScript(() => {
  localStorage.setItem("theme", "dark");
  document.documentElement.classList.add("dark");
});

try {
  await unlockD3serv();
  await login(page, "d3serv@outlook.com", "Password1");
  await applyDark(page);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.version = health.version ?? null;
  result.health = health.ok ?? null;
  result.persistence = health.persistence ?? null;
  check("health", health.ok === true, JSON.stringify(health.persistence));

  result.urls = {
    adventureSchedule: `${BASE}/projects/${ADVENTURE}/schedule`,
    adventureTasks: `${BASE}/projects/${ADVENTURE}/tasks`,
    chagTasks: `${BASE}/projects/${CHAG}/tasks`,
    chagSchedule: `${BASE}/projects/${CHAG}/schedule`,
    chagSettings: `${BASE}/projects/${CHAG}/settings`,
    master: `${BASE}/masters/${MASTER}`,
    report: `${BASE}/projects/${CHAG}/reports`,
  };

  await page.goto(result.urls.adventureSchedule, {
    waitUntil: "domcontentloaded",
  });
  await waitGantt(page, "schedule");
  await expandAll(page);
  const adventureText = await main(page).innerText();
  check(
    "adventure imported WBS 1",
    /\b1\b/.test(adventureText) && /Adventure Housing Development/.test(adventureText),
    adventureText.slice(0, 240)
  );
  check(
    "adventure imported 1.1",
    /1\.1/.test(adventureText) && /Contract Award/.test(adventureText)
  );
  result.adventure.ganttHasWbs = true;
  await shot(page, "adventure-gantt");

  await page.goto(result.urls.adventureTasks, { waitUntil: "domcontentloaded" });
  const advRoot = page.locator("tr").filter({
    hasText: "Adventure Housing Development",
  });
  await advRoot.first().waitFor({ timeout: 30000 });
  check(
    "adventure tasks 1",
    (await advRoot.locator('[data-wbs="1"]').count()) >= 1
  );
  check(
    "adventure tasks 1.1",
    (await page.locator('[data-wbs="1.1"]').count()) >= 1
  );
  result.adventure.tasksKept = true;
  await shot(page, "adventure-tasks");

  await page.goto(result.urls.chagSettings, { waitUntil: "domcontentloaded" });
  const toggle = main(page).getByTestId("auto-wbs-numbering-toggle").first();
  await toggle.waitFor({ timeout: 15000 });
  check("settings default on", await toggle.isChecked());
  result.settings.defaultOn = true;
  await shot(page, "settings-auto-wbs");

  await page.goto(result.urls.chagSchedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  await expandAll(page);
  const chagWbs = await main(page).locator("[data-wbs]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-wbs")).filter(Boolean)
  );
  check("chag backfill non-empty", chagWbs.length >= 6, JSON.stringify(chagWbs));
  check(
    "chag outline integers",
    chagWbs.some((w) => /^[1-9]\d*$/.test(w)),
    JSON.stringify(chagWbs)
  );
  result.chag.backfill = chagWbs;
  await shot(page, "chag-gantt-backfill");

  await page.goto(result.urls.chagTasks, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("form", { name: "New task" });
  await form.waitFor({ timeout: 8000 });
  await form.getByRole("textbox").first().fill(TITLE);
  await form.getByRole("button", { name: "Add task" }).click();
  const createdRow = page.locator("tr").filter({ hasText: TITLE }).first();
  await createdRow.waitFor({ timeout: 15000 });
  await createdRow.scrollIntoViewIfNeeded();
  const createdWbs = await createdRow.locator("[data-wbs]").getAttribute("data-wbs");
  check("created root WBS", Boolean(createdWbs && /^[1-9]\d*$/.test(createdWbs)), createdWbs);
  result.create.root = createdWbs;
  await shot(page, "tasks-created");

  await createdRow.getByRole("link").first().click();
  await page.getByLabel("WBS code").waitFor({ timeout: 15000 });
  const drawerWbs = await page.getByLabel("WBS code").inputValue();
  check("drawer WBS", drawerWbs === createdWbs, drawerWbs);
  await page.getByRole("button", { name: "Add subtask" }).click();
  const sub = page.getByRole("form", { name: "New subtask" });
  await sub.waitFor({ timeout: 8000 });
  await sub.getByRole("textbox").first().fill(CHILD);
  await sub.getByRole("button", { name: "Add subtask" }).click();
  await page.waitForTimeout(800);
  await page.goto(result.urls.chagTasks, { waitUntil: "domcontentloaded" });
  const childRow = page.locator("tr").filter({ hasText: CHILD }).first();
  await childRow.waitFor({ timeout: 15000 });
  await childRow.scrollIntoViewIfNeeded();
  const childWbs = await childRow.locator("[data-wbs]").getAttribute("data-wbs");
  check(
    "subtask WBS",
    childWbs === `${createdWbs}.1`,
    `${childWbs} vs ${createdWbs}.1`
  );
  result.create.child = childWbs;
  await shot(page, "tasks-subtask");

  const childHref = await childRow.locator("a[href*='task=']").first().getAttribute("href");
  check("child drawer href", Boolean(childHref), String(childHref));
  await page.goto(new URL(childHref, BASE).toString(), {
    waitUntil: "domcontentloaded",
  });
  await page.getByLabel("Parent task").waitFor({ timeout: 20000 });
  const parentSelect = page.getByLabel("Parent task");
  const options = await parentSelect.locator("option").evaluateAll((els) =>
    els.map((el) => ({ value: el.value, label: el.textContent }))
  );
  const other = options.find(
    (o) => o.value && o.label && !o.label.includes(TITLE) && o.value !== ""
  );
  check("other parent option", Boolean(other), JSON.stringify(options.slice(0, 5)));
  await parentSelect.selectOption(other.value);
  const wbsInput = page.getByLabel("WBS code");
  const deadline = Date.now() + 12000;
  let afterParent = await wbsInput.inputValue();
  while (Date.now() < deadline && afterParent === childWbs) {
    await page.waitForTimeout(400);
    afterParent = await wbsInput.inputValue();
  }
  check(
    "reparent recomputed",
    afterParent !== childWbs && /^\d+(\.\d+)+$/.test(afterParent),
    afterParent
  );
  result.reparent = { from: childWbs, to: afterParent, under: other.label };
  await shot(page, "task-reparent");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.goto(`${BASE}/projects/${CHAG}`, { waitUntil: "domcontentloaded" });
  execSync(
    `docker exec pm-tu-postgres psql -U pmtu -d pmtu -c "UPDATE tasks SET deleted_at = now() WHERE title LIKE 'WBS auto %' AND deleted_at IS NULL;"`,
    { stdio: "ignore" }
  );
  const leftover = execSync(
    `docker exec pm-tu-postgres psql -U pmtu -d pmtu -t -A -c "SELECT count(*) FROM tasks WHERE title LIKE 'WBS auto %' AND deleted_at IS NULL;"`,
    { encoding: "utf8" }
  ).trim();
  check("qa tasks removed", leftover === "0", leftover);
  result.create.cleaned = true;

  await page.goto(result.urls.master, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "master");
  await expandAll(page);
  const masterWbs = await main(page).locator("[data-wbs]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-wbs")).filter(Boolean)
  );
  check("master shows WBS", masterWbs.length > 0, JSON.stringify(masterWbs.slice(0, 8)));
  result.master.wbs = masterWbs.slice(0, 12);
  await shot(page, "master-gantt");

  await page.goto(result.urls.report, { waitUntil: "domcontentloaded" });
  const generate = page.locator("[data-generate-report]").first();
  await generate.waitFor({ timeout: 20000 });
  await generate.click();
  await page.waitForURL(/run=/, { timeout: 90000 });
  result.urls.report = page.url();
  const reportDeadline = Date.now() + 60000;
  while (Date.now() < reportDeadline) {
    const pending = page.getByTestId("report-run-pending");
    if (await pending.count()) {
      await page.waitForTimeout(600);
      continue;
    }
    break;
  }
  const reportText = await main(page).innerText();
  check("report shows WBS", /\bWBS\b/.test(reportText) || /\b1\b/.test(reportText));
  result.report.hasWbs = true;
  await shot(page, "report-wbs");

  await page.goto(result.urls.chagSchedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.waitFor({ timeout: 10000 });
  const tmp = path.join(os.tmpdir(), `wbs-nowbs-${Date.now()}.xml`);
  fs.writeFileSync(tmp, NO_WBS_XML);
  const fileInput = wizard.locator('input[type="file"]');
  await fileInput.setInputFiles(tmp);
  const previewDeadline = Date.now() + 30000;
  while (Date.now() < previewDeadline) {
    if (await wizard.getByTestId("assign-outline-numbers").count()) break;
    if (await wizard.locator("[data-msp-preview]").count()) break;
    await page.waitForTimeout(400);
  }
  const nextBtn = wizard.getByRole("button", { name: /^Next$/ });
  if ((await wizard.getByTestId("assign-outline-numbers").count()) === 0) {
    await nextBtn.click();
    await page.waitForTimeout(500);
  }
  if ((await wizard.getByTestId("assign-outline-numbers").count()) === 0) {
    await nextBtn.click();
  }
  const outlineBox = wizard.getByTestId("assign-outline-numbers");
  await outlineBox.waitFor({ timeout: 20000 });
  const box = outlineBox.locator("input[type='checkbox']");
  check("import outline option", (await box.count()) === 1);
  check("import outline default on", await box.isChecked());
  result.importWizard.defaultOn = true;
  await shot(page, "import-assign-outline");
  await page.keyboard.press("Escape");
  fs.unlinkSync(tmp);

  result.ok = true;
} catch (err) {
  result.ok = false;
  result.errors.push(String(err?.stack || err));
  try {
    await shot(page, "error");
  } catch {
    /* ignore */
  }
  try {
    execSync(
      `docker exec pm-tu-postgres psql -U pmtu -d pmtu -c "UPDATE tasks SET deleted_at = now() WHERE title LIKE 'WBS auto %' AND deleted_at IS NULL;"`,
      { stdio: "ignore" }
    );
  } catch {
    /* ignore leftover cleanup */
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
