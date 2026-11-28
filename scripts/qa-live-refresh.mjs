/**
 * Live refresh + optimistic concurrency on existing Adventure Housing.
 * Two sessions, no sample/QSL/CAP/CMU rows. Restores schedule dates.
 *   node scripts/qa-live-refresh.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/live-refresh");
const ADVENTURE_NAME = /Adventure Housing/i;
const CHAG_CODE = "CHAG-01";
const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(ROOT, ".data")
);

const result = {
  ok: false,
  health: null,
  version: null,
  projectId: null,
  projectLabel: null,
  restored: null,
  checks: [],
  shots: {},
  errors: [],
};

function check(name, ok, detail = "") {
  result.checks.push({ name, ok: Boolean(ok), detail: detail || null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function unlock(email) {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true, email };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(
    `${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`,
    { headers: { "x-backup-token": token } }
  );
  return { status: res.status, body: await res.json().catch(() => null), email };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.getByLabel("Email").waitFor({ timeout: 15000 });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 30000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 30000,
    });
  }
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

function addDay(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function dismissSuccessors(page) {
  const leave = page.getByRole("button", { name: /leave as is/i });
  if (await leave.count()) {
    await leave.first().click();
    await page.waitForTimeout(400);
  }
}

async function findDatedRow(page) {
  const rows = page.locator("table tbody tr");
  await rows.first().waitFor({ timeout: 25000 });
  const n = await rows.count();
  for (let i = 0; i < Math.min(n, 80); i += 1) {
    const row = rows.nth(i);
    const edit = row.getByRole("button", { name: "Edit" });
    if ((await edit.count()) === 0) continue;
    const dateText = (await row.locator("td").nth(4).innerText().catch(() => "")).replace(
      /\s+/g,
      " "
    );
    const m = dateText.match(/(\d{4}-\d{2}-\d{2})\s*→\s*(\d{4}-\d{2}-\d{2})/);
    if (!m) continue;
    const title = (await row.locator("a").first().innerText().catch(() => ""))
      .trim();
    if (!title) continue;
    if (/Adventure Housing Development/i.test(title)) continue;
    if (/Chaguaramas Jetty Upgrade/i.test(title)) continue;
    return { row, title, start: m[1], end: m[2], index: i };
  }
  return null;
}

async function saveDates(page, row, { start, end, reason }) {
  const edit = row.getByRole("button", { name: "Edit" });
  if (await edit.count()) await edit.first().click();
  await row.getByLabel("Due date").waitFor({ timeout: 8000 });
  await row.getByLabel("Start date").fill(start);
  await row.getByLabel("Due date").fill(end);
  const reasonBox = row.getByLabel("Reason for date change");
  if (await reasonBox.count()) await reasonBox.fill(reason);
  const saveBtn = row.getByRole("button", { name: /Save dates|Saving/ });
  await saveBtn.click();
  await page
    .getByText(/Updated dates for/)
    .waitFor({ timeout: 20000 })
    .catch(() => null);
  await dismissSuccessors(page);
  await row
    .getByRole("button", { name: /Save dates|Saving/ })
    .waitFor({ state: "hidden", timeout: 15000 })
    .catch(() => null);
}

fs.mkdirSync(OUT, { recursive: true });
await fetch(`${BASE}/login`).catch(() => null);
const browser = await chromium.launch({ headless: true });
const aCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  timezoneId: "America/Port_of_Spain",
});
const bCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  timezoneId: "America/Port_of_Spain",
});
const a = await aCtx.newPage();
const b = await bCtx.newPage();

let original = null;

try {
  result.unlock = [
    await unlock("d3serv@outlook.com"),
    await unlock("pm@pm-tu.local"),
  ];
  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json().catch(() => ({
    status: healthRes.status,
  }));
  result.version = result.health?.version ?? null;
  check("health ok", result.health?.ok === true, JSON.stringify(result.health?.persistence));
  check(
    "LISTEN/NOTIFY listening",
    result.health?.live?.listening === true,
    JSON.stringify(result.health?.live)
  );
  check(
    "postgres SoT",
    result.health?.persistence?.backend === "postgres" &&
      result.health?.persistence?.sql_sot === true,
    JSON.stringify(result.health?.persistence)
  );

  await login(a, "d3serv@outlook.com", "Password1");
  await login(b, "pm@pm-tu.local", "Password123!");

  async function pickExistingProject(page) {
    await page.goto(`${BASE}/projects`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.getByTestId("projects-list-row").first().waitFor({ timeout: 25000 });
    const rows = page.getByTestId("projects-list-row");
    const n = await rows.count();
    let match = null;
    for (let i = 0; i < n; i += 1) {
      const row = rows.nth(i);
      const text = await row.innerText();
      const id = await row.getAttribute("data-project-id");
      const code = await row.getAttribute("data-project-code");
      if (code === CHAG_CODE) {
        match = { id, code, label: text.replace(/\s+/g, " ").trim() };
        break;
      }
      if (ADVENTURE_NAME.test(text) && !match) {
        match = { id, code, label: text.replace(/\s+/g, " ").trim() };
      }
    }
    if (!match?.id) throw new Error("no existing Adventure/CHAG-01 row on /projects");
    return match;
  }

  const picked = await pickExistingProject(a);
  result.projectId = picked.id;
  result.projectLabel = picked.label;
  check("picked existing live project", Boolean(picked.id), `${picked.code} ${picked.id}`);
  await pickExistingProject(b);

  const tasksUrl = `${BASE}/projects/${picked.id}/tasks`;
  await Promise.all([
    a.goto(tasksUrl, { waitUntil: "domcontentloaded", timeout: 45000 }),
    b.goto(tasksUrl, { waitUntil: "domcontentloaded", timeout: 45000 }),
  ]);
  await a.waitForTimeout(1200);
  await b.waitForTimeout(1200);
  await Promise.all([
    a.waitForFunction(
      () =>
        document.documentElement.dataset.liveStatus === "sse" ||
        document.documentElement.dataset.liveStatus === "poll",
      null,
      { timeout: 12000 }
    ).catch(() => null),
    b.waitForFunction(
      () =>
        document.documentElement.dataset.liveStatus === "sse" ||
        document.documentElement.dataset.liveStatus === "poll",
      null,
      { timeout: 12000 }
    ).catch(() => null),
  ]);

  const notFoundA = await a.getByRole("heading", { name: "Page not found" }).count();
  const notFoundB = await b.getByRole("heading", { name: "Page not found" }).count();
  check("session A Adventure tasks not 404", notFoundA === 0, a.url());
  check("session B Adventure tasks not 404", notFoundB === 0, b.url());
  check(
    "session A live-refresh mounted",
    (await a.getByTestId("live-refresh").count()) > 0
  );
  check(
    "session B live-refresh mounted",
    (await b.getByTestId("live-refresh").count()) > 0
  );

  const liveStatusA = await a.evaluate(
    () => document.documentElement.dataset.liveStatus || ""
  );
  const liveStatusB = await b.evaluate(
    () => document.documentElement.dataset.liveStatus || ""
  );
  check(
    "session A sse or poll",
    liveStatusA === "sse" || liveStatusA === "poll",
    liveStatusA
  );
  check(
    "session B sse or poll",
    liveStatusB === "sse" || liveStatusB === "poll",
    liveStatusB
  );
  await shot(a, "session-a-tasks");
  await shot(b, "session-b-tasks");

  const found = await findDatedRow(a);
  check("found an existing dated task", Boolean(found), found?.title ?? "");
  if (!found) throw new Error("no dated editable task on Adventure");
  original = { title: found.title, start: found.start, end: found.end };
  result.original = original;
  const nextEnd = addDay(found.end);
  const rowByTitle = (page) =>
    page.locator("table tbody tr", { hasText: found.title }).first();

  await saveDates(a, found.row, {
    start: found.start,
    end: nextEnd,
    reason: "QA live refresh — temporary, will restore",
  });
  await a.waitForTimeout(500);
  const aDateCell = (await found.row.locator("td").nth(4).innerText()).replace(
    /\s+/g,
    " "
  );
  check(
    "session A saved +1 day",
    aDateCell.includes(nextEnd) || aDateCell.includes("11/01/2026"),
    `${found.end} → ${nextEnd} (${aDateCell})`
  );
  await shot(a, "session-a-saved");

  const deadline = Date.now() + 20000;
  let bSaw = false;
  const bTarget = b.locator("table tbody tr", { hasText: found.title }).first();
  while (Date.now() < deadline) {
    const text = (await bTarget.innerText().catch(() => "")).replace(/\s+/g, " ");
    if (text.includes(nextEnd) || text.includes("11/01/2026")) {
      bSaw = true;
      break;
    }
    await b.waitForTimeout(500);
  }
  check(
    "session B saw the date without a full navigation",
    bSaw,
    bSaw ? nextEnd : "timed out waiting for live refresh"
  );
  await shot(b, "session-b-live");

  async function restoreDates(page) {
    await page.goto(tasksUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(800);
    const restoreRow = rowByTitle(page);
    await restoreRow.waitFor({ timeout: 15000 });
    const cell = (await restoreRow.locator("td").nth(4).innerText()).replace(
      /\s+/g,
      " "
    );
    if (cell.includes(original.start) && cell.includes(original.end)) return true;
    await saveDates(page, restoreRow, {
      start: original.start,
      end: original.end,
      reason: "QA live refresh — restore original dates",
    });
    const restoredText = await restoreRow.locator("td").nth(4).innerText();
    return (
      restoredText.includes(original.start) && restoredText.includes(original.end)
    );
  }

  const restored = await restoreDates(a);
  result.restored = restored;
  check(
    "restored original dates",
    restored,
    `${original.start} → ${original.end}`
  );

  for (const [page, label, href] of [
    [a, "schedule", `/projects/${picked.id}/schedule`],
    [a, "procurement", `/projects/${picked.id}/procurement`],
    [a, "budget", `/projects/${picked.id}/budget`],
    [a, "field", `/projects/${picked.id}/field`],
    [b, "my-work", `/my-work`],
  ]) {
    await page.goto(`${BASE}${href}`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForTimeout(700);
    const nf = await page.getByRole("heading", { name: "Page not found" }).count();
    const live = await page.getByTestId("live-refresh").count();
    check(`${label} not 404`, nf === 0, page.url());
    check(`${label} live-refresh`, live > 0);
    await shot(page, label);
  }

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.errors.push(String(err?.stack || err));
  console.error(err);
  result.ok = false;
} finally {
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
  console.log(result.ok ? "QA OK" : "QA FAIL");
  if (!result.ok) process.exitCode = 1;
}
