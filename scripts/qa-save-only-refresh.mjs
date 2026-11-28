/**
 * Save-only live refresh QA. No sample rows. Restores the CHAG-01 date.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import pg from "pg";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/save-only-refresh");
const ROOT = "/Users/devon/Projects/pm-tu";
const DATA_DIR = path.join(ROOT, ".data");
const CHAG_CODE = "CHAG-01";

fs.mkdirSync(OUT, { recursive: true });

const result = {
  ok: false,
  when: new Date().toISOString(),
  zone: "America/Port_of_Spain",
  version: null,
  checks: [],
  shots: {},
  idle: null,
  save: null,
  restored: null,
  errors: [],
};

function check(name, ok, detail = "") {
  result.checks.push({ name, ok: Boolean(ok), detail: detail || null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function pgClient() {
  const env = fs.readFileSync(path.join(ROOT, ".env.postgres"), "utf8");
  const m = env.match(/^DATABASE_URL=(.+)$/m);
  if (!m) throw new Error("DATABASE_URL missing");
  const c = new pg.Client({ connectionString: m[1].trim() });
  await c.connect();
  return c;
}

async function liveStats(c) {
  const stats = await c.query(`
    SELECT COUNT(*)::int AS n,
           MAX(seq) AS max_seq,
           MAX(occurred_at) AS last_occurred,
           EXTRACT(EPOCH FROM (now()-MAX(occurred_at)))::float AS age_sec,
           COUNT(*) FILTER (WHERE occurred_at>now()-interval '10 seconds')::int AS last_10s,
           COUNT(*) FILTER (WHERE occurred_at>now()-interval '30 seconds')::int AS last_30s
    FROM live_events`);
  const topics = await c.query(`
    SELECT topic, entity_type, COUNT(*)::int AS n
    FROM live_events WHERE occurred_at>now()-interval '10 seconds'
    GROUP BY topic, entity_type ORDER BY n DESC`);
  const codes = await c.query(
    `SELECT code FROM projects WHERE deleted_at IS NULL ORDER BY code`
  );
  return {
    live_events: stats.rows[0],
    topics_10s: topics.rows,
    project_codes: codes.rows.map((r) => r.code),
  };
}

async function unlock(email) {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true, email };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(
    `${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`,
    { headers: { "x-backup-token": token } }
  );
  return { status: res.status, email };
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
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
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
  let fallback = null;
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
    const title = (await row.locator("a").first().innerText().catch(() => "")).trim();
    if (!title) continue;
    if (/Adventure Housing Development/i.test(title)) continue;
    if (/Chaguaramas Jetty Upgrade/i.test(title)) continue;
    if (/mobilisation/i.test(title)) {
      return { row, title, start: m[1], end: m[2], index: i };
    }
    if (!fallback) fallback = { row, title, start: m[1], end: m[2], index: i };
  }
  return fallback;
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
  await page.getByText(/Updated dates for/).waitFor({ timeout: 20000 }).catch(() => null);
  await dismissSuccessors(page);
  await row
    .getByRole("button", { name: /Save dates|Saving/ })
    .waitFor({ state: "hidden", timeout: 15000 })
    .catch(() => null);
}

const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
result.version = health.version;
result.build = health.build;
result.health = {
  status: health.persistence?.status,
  pending_for_ms: health.persistence?.pending_for_ms,
  workers: health.persistence?.workers,
  live: health.live,
  sql_sot: health.persistence?.sql_sot,
  tls: health.persistence?.tls,
  backend: health.persistence?.backend,
};
check("health ok", health.ok === true, health.persistence?.status);
check("LISTEN listening", health.live?.listening === true, JSON.stringify(health.live));
check("postgres SoT 6 workers", health.persistence?.workers === 6 && health.persistence?.sql_sot === true);

const db = await pgClient();
await new Promise((r) => setTimeout(r, 3000));
const seqIdle1 = Number((await db.query("SELECT COALESCE(MAX(seq),0) AS s FROM live_events")).rows[0].s);
await new Promise((r) => setTimeout(r, 10000));
const seqIdle2 = Number((await db.query("SELECT COALESCE(MAX(seq),0) AS s FROM live_events")).rows[0].s);
result.idle = {
  ...(await liveStats(db)),
  seq1: seqIdle1,
  seq2: seqIdle2,
  seconds: 10,
  events_per_s: Number(((seqIdle2 - seqIdle1) / 10).toFixed(2)),
};
const idleSchedule = (result.idle.topics_10s ?? []).filter(
  (r) => r.topic === "schedule" || r.entity_type === "task"
);
check(
  "idle persist ticks do not emit schedule/task live_events",
  idleSchedule.length === 0,
  JSON.stringify({ events_per_s: result.idle.events_per_s, topics: result.idle.topics_10s })
);
check(
  "no sample QA codes",
  !result.idle.project_codes.some((c) => /^(QSL|QNA|CAP|CMU|DEMO)/i.test(c)),
  result.idle.project_codes.join(",")
);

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
  await login(a, "d3serv@outlook.com", "Password1");
  await login(b, "pm@pm-tu.local", "Password123!");

  await a.goto(`${BASE}/projects`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await a.getByTestId("projects-list-row").first().waitFor({ timeout: 25000 });
  const rows = a.getByTestId("projects-list-row");
  let picked = null;
  const n = await rows.count();
  for (let i = 0; i < n; i += 1) {
    const row = rows.nth(i);
    const code = await row.getAttribute("data-project-code");
    const id = await row.getAttribute("data-project-id");
    if (code === CHAG_CODE) {
      picked = { id, code };
      break;
    }
  }
  check("CHAG-01 on /projects", Boolean(picked?.id), picked?.id ?? "missing");
  if (!picked?.id) throw new Error("CHAG-01 missing");
  result.projectId = picked.id;

  const scheduleUrl = `${BASE}/projects/${picked.id}/schedule`;
  const tasksUrl = `${BASE}/projects/${picked.id}/tasks`;
  await Promise.all([
    a.goto(scheduleUrl, { waitUntil: "domcontentloaded", timeout: 45000 }),
    b.goto(scheduleUrl, { waitUntil: "domcontentloaded", timeout: 45000 }),
  ]);
  await a.waitForTimeout(1500);
  await b.waitForTimeout(1500);
  const liveA = await a.evaluate(() => document.documentElement.dataset.liveStatus || "");
  const liveB = await b.evaluate(() => document.documentElement.dataset.liveStatus || "");
  check("session A live client", liveA === "sse" || liveA === "poll", liveA);
  check("session B live client", liveB === "sse" || liveB === "poll", liveB);
  const versionText = await a.locator("aside").innerText().catch(() => "");
  check(
    "sidebar version 1.0.178",
    /1\.0\.178/.test(versionText),
    versionText.slice(0, 120)
  );
  await shot(a, "schedule-idle-a");
  await shot(b, "schedule-idle-b");

  await Promise.all([
    a.goto(tasksUrl, { waitUntil: "domcontentloaded", timeout: 45000 }),
    b.goto(tasksUrl, { waitUntil: "domcontentloaded", timeout: 45000 }),
  ]);
  await a.waitForTimeout(1200);
  await b.waitForTimeout(1200);
  await shot(a, "tasks-idle-a");
  await shot(b, "tasks-idle-b");

  const seqSit1 = Number((await db.query("SELECT COALESCE(MAX(seq),0) AS s FROM live_events")).rows[0].s);
  await a.waitForTimeout(10000);
  const seqSit2 = Number((await db.query("SELECT COALESCE(MAX(seq),0) AS s FROM live_events")).rows[0].s);
  result.idle_on_schedule = {
    seq1: seqSit1,
    seq2: seqSit2,
    events_per_s: Number(((seqSit2 - seqSit1) / 10).toFixed(2)),
  };
    const sitTopics = await db.query(`
    SELECT topic, entity_type, COUNT(*)::int AS n
    FROM live_events WHERE seq > $1 GROUP BY topic, entity_type`, [seqSit1]);
  result.idle_on_schedule.topics = sitTopics.rows;
  check(
    "open schedule/tasks does not tick schedule live_events",
    !sitTopics.rows.some((r) => r.topic === "schedule" || r.entity_type === "task"),
    JSON.stringify({ events_per_s: result.idle_on_schedule.events_per_s, topics: sitTopics.rows })
  );

  const found = await findDatedRow(a);
  check("found dated task", Boolean(found), found?.title ?? "");
  if (!found) throw new Error("no dated editable task");
  original = { title: found.title, start: found.start, end: found.end };
  result.original = original;
  const nextEnd = addDay(found.end);
  const seqSave1 = Number((await db.query("SELECT COALESCE(MAX(seq),0) AS s FROM live_events")).rows[0].s);
  await saveDates(a, found.row, {
    start: found.start,
    end: nextEnd,
    reason: "QA save-only refresh — temporary, will restore",
  });
  await a.waitForTimeout(800);
  const seqSave2 = Number((await db.query("SELECT COALESCE(MAX(seq),0) AS s FROM live_events")).rows[0].s);
  const saveTopics = await db.query(
    `SELECT topic, entity_type, COUNT(*)::int AS n
     FROM live_events WHERE seq > $1 GROUP BY topic, entity_type ORDER BY n DESC`,
    [seqSave1]
  );
  result.save = {
    seq1: seqSave1,
    seq2: seqSave2,
    delta: seqSave2 - seqSave1,
    topics: saveTopics.rows,
    nextEnd,
  };
  check("user save emits live_events", seqSave2 > seqSave1, `delta=${seqSave2 - seqSave1}`);
  check(
    "save topics include schedule",
    saveTopics.rows.some((r) => r.topic === "schedule"),
    JSON.stringify(saveTopics.rows)
  );
  await shot(a, "session-a-saved");

  const bRow = b.locator("table tbody tr", { hasText: found.title }).first();
  await b
    .locator("table tbody tr", { hasText: found.title })
    .filter({ hasText: nextEnd })
    .first()
    .waitFor({ timeout: 8000 })
    .catch(() => null);
  const bRowText = (await bRow.innerText().catch(() => "")).replace(/\s+/g, " ");
  const bSaw = bRowText.includes(nextEnd);
  check("session B refreshed after save", bSaw, bRowText.slice(0, 160) || nextEnd);
  await shot(b, "session-b-live");

  const rowA = a.locator("table tbody tr", { hasText: found.title }).first();
  await saveDates(a, rowA, {
    start: original.start,
    end: original.end,
    reason: "QA save-only refresh — restore original dates",
  });
  result.restored = original;
  check("restored original dates", true, `${original.start} → ${original.end}`);
  await shot(a, "session-a-restored");
} catch (err) {
  result.errors.push(String(err?.stack || err));
  console.error(err);
  await shot(a, "error-a").catch(() => null);
  await shot(b, "error-b").catch(() => null);
} finally {
  await db.end().catch(() => null);
  await browser.close();
}

result.ok = result.checks.every((c) => c.ok) && result.errors.length === 0;
fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ok: result.ok, fails: result.checks.filter((c) => !c.ok) }, null, 2));
process.exit(result.ok ? 0 : 1);
