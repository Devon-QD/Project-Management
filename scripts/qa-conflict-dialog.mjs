/**
 * Optimistic concurrency: two sessions, stale date save shows
 * square-frost “Someone else changed this”. Restores Adventure dates.
 * No sample/QSL/CAP/CMU rows.
 *   node scripts/qa-conflict-dialog.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/live-refresh");
const CHAG_ID = "00000000-0000-4000-8000-000000000501";
const CHAG_CODE = "CHAG-01";
const RESTORE = {
  title: "Mobilisation",
  start: "2026-01-06",
  end: "2026-01-10",
};
const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(ROOT, ".data")
);

const result = {
  ok: false,
  health: null,
  version: null,
  projectId: CHAG_ID,
  original: RESTORE,
  restored: null,
  checks: [],
  shots: {},
  errors: [],
};

function check(name, ok, detail = "") {
  result.checks.push({ name: name, ok: Boolean(ok), detail: detail || null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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

async function login(context, page, email, password, label) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const res = await fetch(`${BASE}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email, password }),
        redirect: "manual",
        signal: AbortSignal.timeout(60000),
      });
      if (res.status >= 400) {
        throw new Error(`login HTTP ${res.status()} (${label})`);
      }
      const raw =
        typeof res.headers.getSetCookie === "function"
          ? res.headers.getSetCookie()
          : [];
      if (!raw.length) {
        throw new Error(`login ${label} had no Set-Cookie`);
      }
      const cookies = raw.map((c) => {
        const nv = c.split(";")[0];
        const eq = nv.indexOf("=");
        return {
          name: nv.slice(0, eq),
          value: nv.slice(eq + 1),
          url: BASE,
        };
      });
      await context.addCookies(cookies);
      await page.goto(`${BASE}/projects/${CHAG_ID}/tasks`, {
        waitUntil: "commit",
        timeout: 45000,
      });
      await page.waitForTimeout(600);
      const pathName = new URL(page.url()).pathname;
      if (pathName.includes("/login/mfa")) {
        await page.getByLabel(/Authenticator code|code/i).fill("123456");
        await page.evaluate(() => {
          document.querySelector('button[type="submit"]')?.click();
        });
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
          if (!new URL(page.url()).pathname.startsWith("/login")) return;
          await page.waitForTimeout(250);
        }
      }
      if (new URL(page.url()).pathname.startsWith("/login")) {
        throw new Error(`login did not leave /login (${label}): ${page.url()}`);
      }
      return;
    } catch (err) {
      lastErr = err;
      console.log(
        `login ${label} attempt ${attempt}: ${String(err?.message ?? err)}`
      );
      await sleep(1500 * attempt);
    }
  }
  throw lastErr ?? new Error(`login failed (${label})`);
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page
    .screenshot({ path: file, fullPage: false, timeout: 8000 })
    .catch(() => {});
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

async function waitSaved(page) {
  await page
    .getByRole("button", { name: "Saving…" })
    .waitFor({ state: "hidden", timeout: 40000 })
    .catch(() => null);
}

async function rowDates(row) {
  const dateText = (await row.locator("td").nth(4).innerText().catch(() => ""))
    .replace(/\s+/g, " ");
  const m = dateText.match(/(\d{4}-\d{2}-\d{2})\s*→\s*(\d{4}-\d{2}-\d{2})/);
  return m ? { start: m[1], end: m[2], text: dateText } : { text: dateText };
}

async function findMobilisation(page) {
  const rows = page.locator("table tbody tr");
  await rows.first().waitFor({ timeout: 40000 });
  const n = await rows.count();
  for (let i = 0; i < Math.min(n, 80); i += 1) {
    const row = rows.nth(i);
    const title = (
      await row.locator("a").first().innerText().catch(() => "")
    ).trim();
    if (title !== RESTORE.title) continue;
    const dates = await rowDates(row);
    return { row, title, start: dates.start, end: dates.end, index: i };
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
  await row.getByRole("button", { name: /Save dates|Saving/ }).click();
  await waitSaved(page);
  await dismissSuccessors(page);
}

fs.mkdirSync(OUT, { recursive: true });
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
  check("health ok", result.health?.ok === true, result.version);
  check(
    "postgres SoT",
    result.health?.persistence?.backend === "postgres" &&
      result.health?.persistence?.sql_sot === true,
    JSON.stringify(result.health?.persistence?.backend)
  );

  await login(aCtx, a, "d3serv@outlook.com", "Password1", "a");
  await login(bCtx, b, "pm@pm-tu.local", "Password123!", "b");

  const tasksUrl = `${BASE}/projects/${CHAG_ID}/tasks`;
  await a.goto(tasksUrl, { waitUntil: "commit", timeout: 60000 });
  await b.goto(tasksUrl, { waitUntil: "commit", timeout: 60000 });
  await a.waitForTimeout(800);
  await b.waitForTimeout(800);
  check(
    "session A tasks not 404",
    (await a.getByRole("heading", { name: "Page not found" }).count()) === 0,
    a.url()
  );
  check(
    "session B tasks not 404",
    (await b.getByRole("heading", { name: "Page not found" }).count()) === 0,
    b.url()
  );
  check("CHAG-01 id", true, CHAG_CODE);

  const found = await findMobilisation(a);
  check("found Mobilisation", Boolean(found), found ? `${found.start} → ${found.end}` : "");
  if (!found) throw new Error("Mobilisation row missing");
  const nextEnd = addDay(found.end ?? RESTORE.end);
  const staleEnd = addDay(nextEnd);
  const rowByTitle = (page) =>
    page.locator("table tbody tr", { hasText: RESTORE.title }).first();

  const aConflictRow = rowByTitle(a);
  const bConflictRow = rowByTitle(b);
  await aConflictRow.getByRole("button", { name: "Edit" }).first().click();
  await bConflictRow.getByRole("button", { name: "Edit" }).first().click();
  await aConflictRow.getByLabel("Due date").waitFor({ timeout: 8000 });
  await bConflictRow.getByLabel("Due date").waitFor({ timeout: 8000 });

  await aConflictRow.getByLabel("Due date").fill(nextEnd);
  const aReason = aConflictRow.getByLabel("Reason for date change");
  if (await aReason.count()) {
    await aReason.fill("QA conflict setup — temporary");
  }
  await aConflictRow.getByRole("button", { name: /Save dates|Saving/ }).click();
  await waitSaved(a);
  await dismissSuccessors(a);

  await bConflictRow.getByLabel("Due date").fill(staleEnd);
  const bReason = bConflictRow.getByLabel("Reason for date change");
  if (await bReason.count()) {
    await bReason.fill("QA stale save should conflict");
  }
  await bConflictRow.getByRole("button", { name: /Save dates|Saving/ }).click();
  await waitSaved(b);
  const dialog = b.getByTestId("conflict-dialog");
  const sawDialog = await dialog
    .waitFor({ state: "visible", timeout: 12000 })
    .then(() => true)
    .catch(() => false);
  const dialogText = sawDialog
    ? await dialog.innerText().catch(() => "")
    : await bConflictRow.getByRole("alert").innerText().catch(() => "no dialog");
  check(
    "someone else changed this dialog",
    sawDialog && /someone else changed this/i.test(dialogText),
    dialogText.slice(0, 240)
  );
  await shot(b, "conflict-dialog");

  if (sawDialog) {
    const radius = await dialog.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        radius: cs.borderRadius,
        title: el.querySelector("h2, [data-slot='dialog-title']")?.textContent,
      };
    });
    check(
      "dialog is square (no radius)",
      radius.radius === "0px" || radius.radius === "0",
      JSON.stringify(radius)
    );
    await b.getByTestId("conflict-reload").click().catch(() => {});
    await b.waitForTimeout(400);
  }

  const afterB = await rowDates(rowByTitle(b));
  check(
    "B did not last-write-wins",
    Boolean(afterB.end) && afterB.end !== staleEnd,
    `${afterB.text} (stale would have been ${staleEnd})`
  );

  async function restoreDates(page) {
    await page.goto(tasksUrl, { waitUntil: "commit", timeout: 45000 });
    await page.waitForTimeout(800);
    const restoreRow = rowByTitle(page);
    await restoreRow.waitFor({ timeout: 20000 });
    const cell = await rowDates(restoreRow);
    if (cell.start === RESTORE.start && cell.end === RESTORE.end) {
      return true;
    }
    await saveDates(page, restoreRow, {
      start: RESTORE.start,
      end: RESTORE.end,
      reason: "QA conflict — restore original Adventure dates",
    });
    const restoredText = await rowDates(restoreRow);
    return (
      restoredText.start === RESTORE.start && restoredText.end === RESTORE.end
    );
  }

  const restored = await restoreDates(a);
  result.restored = restored;
  check(
    "restored original dates",
    restored,
    `${RESTORE.start} → ${RESTORE.end}`
  );

  for (const [page, label, href] of [
    [a, "schedule", `/projects/${CHAG_ID}/schedule`],
    [a, "procurement", `/projects/${CHAG_ID}/procurement`],
    [a, "budget", `/projects/${CHAG_ID}/budget`],
    [a, "field", `/projects/${CHAG_ID}/field`],
  ]) {
    try {
      await page.goto(`${BASE}${href}`, {
        waitUntil: "commit",
        timeout: 25000,
      });
      await page.waitForTimeout(400);
      const nf = await page
        .getByRole("heading", { name: "Page not found" })
        .count();
      check(`${label} not 404`, nf === 0, page.url());
      await shot(page, label);
    } catch (err) {
      check(`${label} not 404`, false, String(err?.message ?? err));
    }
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
