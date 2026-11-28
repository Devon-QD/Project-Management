/**
 * Cross-worker not-found + My Work / session lists (live transport, no extra SSE).
 * Uses existing Adventure Housing. Restores assignee. No sample rows.
 *   node scripts/qa-live-lists.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/live-refresh");
const ADVENTURE = "fd03719a-6488-44f4-8f9e-5dde7e110a83";
const CHAG = "00000000-0000-4000-8000-000000000501";
const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(ROOT, ".data")
);

const result = {
  ok: false,
  health: null,
  version: null,
  adventure: ADVENTURE,
  assigned: null,
  restored: null,
  hammer: null,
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
  await page.goto(`${BASE}/login`, {
    waitUntil: "commit",
    timeout: 60000,
  });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click({
    noWaitAfter: true,
  });
  await page.waitForURL(
    (url) => {
      const p = url.pathname;
      return p.includes("/login/mfa") || !p.startsWith("/login");
    },
    { timeout: 90000, waitUntil: "commit" }
  );
  if (new URL(page.url()).pathname.includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page
      .getByRole("button", { name: /verify|continue|sign in/i })
      .click({ noWaitAfter: true });
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
      timeout: 90000,
      waitUntil: "commit",
    });
  }
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

function myWorkTitles(page) {
  return page.locator("[data-testid='my-work-task'] a").allTextContents();
}

function assigneeSelect(page) {
  return page.locator('select[aria-label="Assignee"]');
}

async function waitAssigneeEnabled(page) {
  await page.waitForFunction(
    () => {
      const els = [...document.querySelectorAll('select[aria-label="Assignee"]')];
      return els.some(
        (el) =>
          el instanceof HTMLSelectElement &&
          !el.disabled &&
          el.getClientRects().length > 0
      );
    },
    null,
    { timeout: 8000 }
  );
}

async function peekBody(res, max = 4096) {
  const reader = res.body?.getReader();
  if (!reader) return await res.text();
  const chunks = [];
  let n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.byteLength;
  }
  try {
    await reader.cancel();
  } catch {
    /* ignore */
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

async function hammerNotFound(cookies) {
  const cookieHeader = cookies
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  // Light routes only — schedule/Gantt HTML stalls the 6 workers.
  const paths = [
    `/projects/${CHAG}/dashboard`,
    `/projects/${ADVENTURE}/dashboard`,
    `/my-work`,
    `/projects`,
    `/inbox`,
    `/account/sessions`,
  ];
  const hits = [];
  for (let round = 0; round < 2; round += 1) {
    for (const p of paths) {
      try {
        const res = await fetch(`${BASE}${p}`, {
          headers: {
            cookie: cookieHeader,
            "cache-control": "no-store",
          },
          redirect: "manual",
          signal: AbortSignal.timeout(12000),
        });
        const body = await peekBody(res);
        const is404 =
          res.status === 404 ||
          /Page not found/i.test(body) ||
          />404</.test(body);
        hits.push({ path: p, status: res.status, is404, round });
      } catch (err) {
        hits.push({
          path: p,
          status: 0,
          is404: false,
          round,
          error: String(err?.message || err),
        });
      }
    }
  }
  return hits;
}

async function setAssigneeByLabel(page, label) {
  const select = assigneeSelect(page).last();
  await select.waitFor({ state: "visible", timeout: 20000 });
  await select.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    (want) => {
      const els = [...document.querySelectorAll('select[aria-label="Assignee"]')];
      return els.some(
        (el) =>
          el instanceof HTMLSelectElement &&
          !el.disabled &&
          [...el.options].some((o) => (o.text || "").includes(want))
      );
    },
    label,
    { timeout: 20000 }
  );
  const value = await select.evaluate((el, want) => {
    const opt = [...el.options].find((o) => (o.text || "").includes(want));
    return opt?.value ?? "";
  }, label);
  if (!value) throw new Error(`no assignee option ${label}`);
  await select.selectOption(value, { timeout: 8000 });
  await page
    .waitForFunction(
      (want) => {
        const el = [...document.querySelectorAll('select[aria-label="Assignee"]')].at(-1);
        return (
          el instanceof HTMLSelectElement &&
          (el.options[el.selectedIndex]?.text || "").includes(want)
        );
      },
      label,
      { timeout: 8000 }
    )
    .catch(() => {});
  return select;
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

let restore = null;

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
    "postgres SoT 6 workers",
    result.health?.persistence?.backend === "postgres" &&
      result.health?.persistence?.workers === 6,
    JSON.stringify({
      backend: result.health?.persistence?.backend,
      workers: result.health?.persistence?.workers,
    })
  );

  await login(a, "d3serv@outlook.com", "Password1");
  await login(b, "pm@pm-tu.local", "Password123!");

  await b.goto(`${BASE}/my-work`, {
    waitUntil: "commit",
    timeout: 60000,
  });
  await b.getByRole("heading", { name: /My work/i }).waitFor({ timeout: 30000 });
  await b.getByTestId("live-refresh").waitFor({ timeout: 15000 }).catch(() => {});
  check(
    "session B My Work not 404",
    (await b.getByRole("heading", { name: "Page not found" }).count()) === 0,
    b.url()
  );
  check(
    "session B live-refresh mounted (existing transport)",
    (await b.getByTestId("live-refresh").count()) > 0
  );
  let beforeTitles = (await myWorkTitles(b)).map((t) => t.trim()).filter(Boolean);
  const hasHandover = (titles) =>
    titles.some((t) => t === "Handover" || t.includes("Handover"));
  if (!hasHandover(beforeTitles)) {
    console.log("Handover missing from Kevin My Work — restoring leftover assignee");
    await a.goto(`${BASE}/projects/${CHAG}/tasks`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    const restoreRow = a.locator("table tbody tr", {
      has: a.locator("a", { hasText: /^Handover$/ }),
    }).first();
    await restoreRow.waitFor({ timeout: 25000 });
    await restoreRow.scrollIntoViewIfNeeded();
    await restoreRow.getByTestId("task-row-menu").click();
    await a.getByTestId("task-row-menu-edit").waitFor({ timeout: 8000 });
    await a.getByTestId("task-row-menu-edit").click();
    await shot(a, "handover-restore-drawer");
    await setAssigneeByLabel(a, "Kevin Ramdial");
    await a.waitForTimeout(1500);
    await b.reload({ waitUntil: "commit", timeout: 45000 }).catch(() => {});
    await b.waitForTimeout(1500);
    beforeTitles = (await myWorkTitles(b)).map((t) => t.trim()).filter(Boolean);
  }
  result.assigned = { before: beforeTitles.slice(0, 12) };
  check(
    "session B My Work lists Handover from SQL (Kevin assignee, open task)",
    hasHandover(beforeTitles),
    beforeTitles.join(" | ")
  );
  await shot(b, "my-work-before");

  await b.goto(`${BASE}/account/sessions`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await b.waitForTimeout(600);
  check(
    "sessions list not 404",
    (await b.getByRole("heading", { name: "Page not found" }).count()) === 0,
    b.url()
  );
  check(
    "sessions list live-refresh mounted",
    (await b.getByTestId("live-refresh").count()) > 0
  );
  await shot(b, "sessions-list");

  await b.goto(`${BASE}/projects`, {
    waitUntil: "commit",
    timeout: 45000,
  });
  await b.waitForTimeout(600);
  check(
    "projects list not 404",
    (await b.getByRole("heading", { name: "Page not found" }).count()) === 0,
    b.url()
  );
  await shot(b, "projects-list");

  console.log("hammering not-found across workers…");
  const cookies = await aCtx.cookies();
  const hits = await hammerNotFound(cookies);
  const bad = hits.filter((h) => h.is404);
  const timedOut = hits.filter((h) => h.status === 0);
  result.hammer = {
    total: hits.length,
    notFound: bad.length,
    timedOut: timedOut.length,
    sample: bad.slice(0, 6),
  };
  check(
    "no sticky 404 across repeated GETs (6 workers)",
    bad.length === 0,
    bad.length
      ? JSON.stringify(bad.slice(0, 4))
      : `${hits.length} hits${timedOut.length ? ` ${timedOut.length} timed out` : ""}`
  );

  await b.goto(`${BASE}/my-work`, {
    waitUntil: "commit",
    timeout: 60000,
  });
  await b.getByRole("heading", { name: /My work/i }).waitFor({ timeout: 30000 }).catch(() => {});

  const tasksUrl = `${BASE}/projects/${CHAG}/tasks`;
  await a.goto(tasksUrl, {
    waitUntil: "commit",
    timeout: 60000,
  });
  await a.waitForTimeout(1500);
  let a404 =
    (await a.getByRole("heading", { name: "Page not found" }).count()) > 0;
  if (a404) {
    await shot(a, "chag-tasks-first-miss");
    await a.reload({ waitUntil: "commit", timeout: 45000 }).catch(() => {});
    await a.waitForTimeout(1500);
    a404 =
      (await a.getByRole("heading", { name: "Page not found" }).count()) > 0;
  }
  check("session A CHAG-01 tasks not 404", !a404, a.url());
  if (a404) throw new Error(`CHAG-01 tasks 404 after reload: ${a.url()}`);

  const rows = a.locator("table tbody tr");
  await rows.first().waitFor({ timeout: 25000 });
  const n = await rows.count();
  let picked = null;
  for (let i = 0; i < Math.min(n, 120); i += 1) {
    const row = rows.nth(i);
    const title = (await row.locator("a").first().innerText().catch(() => "")).trim();
    if (title !== "Handover") continue;
    picked = { row, title, index: i };
    break;
  }
  check("found Handover on CHAG-01 (already Kevin's)", Boolean(picked), picked?.title ?? "");
  if (!picked) throw new Error("Handover row missing on CHAG-01");

  await picked.row.scrollIntoViewIfNeeded();
  await picked.row.getByTestId("task-row-menu").click();
  await a.getByTestId("task-row-menu-edit").waitFor({ timeout: 8000 });
  await a.getByTestId("task-row-menu-edit").click();
  await shot(a, "handover-drawer");
  const assignee = await setAssigneeByLabel(a, "Sara Site");
  await a
    .getByRole("button", { name: /Undo · Assignee/i })
    .waitFor({ timeout: 8000 })
    .catch(() => {});
  await a.waitForTimeout(800);
  const assignedLabel = await assignee.evaluate(
    (el) => el.options[el.selectedIndex]?.text ?? ""
  );
  check("session A moved Handover to Sara", /Sara/i.test(assignedLabel), assignedLabel);
  restore = {
    title: picked.title,
    previous: "00000000-0000-4000-8000-000000000102",
  };
  result.assigned.title = picked.title;
  result.assigned.previous = "Kevin Ramdial";
  result.assigned.liveStatusB = await b.evaluate(
    () => document.documentElement.dataset.liveStatus || ""
  );
  await shot(a, "assignee-changed");

  const hasTitle = (titles, title) =>
    titles.some((t) => t.trim() === title || t.includes(title));

  const deadline = Date.now() + 20000;
  let bDroppedLive = false;
  while (Date.now() < deadline) {
    const titles = await myWorkTitles(b);
    if (!hasTitle(titles, picked.title)) {
      bDroppedLive = true;
      break;
    }
    await b.waitForTimeout(500);
  }
  check(
    "session B My Work dropped the remote assignee without navigation",
    bDroppedLive,
    bDroppedLive
      ? picked.title
      : `timed out liveStatus=${result.assigned.liveStatusB}`
  );
  if (!bDroppedLive) {
    await b.reload({ waitUntil: "commit", timeout: 45000 }).catch(() => {});
    await b.waitForTimeout(1500);
    const afterReload = await myWorkTitles(b);
    check(
      "session B My Work dropped the task after reload (SQL list)",
      !hasTitle(afterReload, picked.title),
      picked.title
    );
  }
  await shot(b, "my-work-live");

  await setAssigneeByLabel(a, "Kevin Ramdial");
  await a.waitForTimeout(1000);
  const restoredOnA = /Kevin/i.test(
    await assignee.evaluate((el) => el.options[el.selectedIndex]?.text ?? "")
  );
  check("restored original assignee (Kevin)", restoredOnA, "Kevin Ramdial");
  result.restored = restoredOnA;

  const backDeadline = Date.now() + 12000;
  let bSawAgain = false;
  while (Date.now() < backDeadline) {
    const titles = await myWorkTitles(b);
    if (hasTitle(titles, picked.title)) {
      bSawAgain = true;
      break;
    }
    await b.waitForTimeout(500);
  }
  if (!bSawAgain) {
    await b.reload({ waitUntil: "commit", timeout: 45000 }).catch(() => {});
    await b.waitForTimeout(1500);
    bSawAgain = hasTitle(await myWorkTitles(b), picked.title);
  }
  check(
    "session B My Work shows Handover after restore",
    bSawAgain,
    picked.title
  );
  await shot(b, "my-work-restored");

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.errors.push(String(err?.stack || err));
  console.error(err);
  result.ok = false;
} finally {
  if (restore) {
    try {
      await setAssigneeByLabel(a, "Kevin Ramdial");
    } catch (restoreErr) {
      result.errors.push(`restore: ${String(restoreErr)}`);
    }
  }
  fs.writeFileSync(path.join(OUT, "lists-qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
  console.log(result.ok ? "QA OK" : "QA FAIL");
  if (!result.ok) process.exitCode = 1;
}
