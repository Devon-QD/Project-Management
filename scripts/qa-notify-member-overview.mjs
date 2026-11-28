/**
 * QA: member.added / member.removed Open (toast, bell, inbox) lands on
 * project Overview. Shared event_key switch lives in notification-href.ts;
 * mention.created is the sibling case — this script does not overwrite it.
 * No sample rows. Restores CHAG-01 extras.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/notify-routes");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const VINCE_ID = "00000000-0000-4000-8000-000000000104";
const OVERVIEW = `/projects/${PROJECT_ID}`;

function check(result, name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

function loadEnv() {
  const file = path.join(ROOT, ".env.postgres");
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

async function sql(text, values = []) {
  const env = loadEnv();
  const client = new pg.Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
}

async function unlock(email) {
  const tokenPath = path.join(ROOT, ".data/backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(
    `${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`,
    { headers: { "x-backup-token": token } }
  );
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathname = new URL(page.url()).pathname;
    if (pathname.includes("/login/mfa")) {
      throw new Error(`MFA on ${page.url()}`);
    }
    if (!pathname.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed for ${email}: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login timed out for ${email}`);
}

async function shot(page, result, name) {
  const file = path.join(OUT_DIR, name);
  await page.screenshot({ path: file, fullPage: false });
  const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
  result.shots[name] = { file, bytes };
  if (bytes < 1000) throw new Error(`screenshot tiny: ${file}`);
}

async function pokeLive(page) {
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("pm-tu:live", {
        detail: {
          seq: Date.now(),
          topic: "my-work",
          orgId: null,
          projectId: null,
          entityType: "notification",
          entityId: null,
          actorId: null,
        },
      })
    );
  });
}

async function feed(page) {
  return page.evaluate(async () => {
    const res = await fetch("/api/notifications?limit=20", { cache: "no-store" });
    return res.json();
  });
}

async function waitUnread(page, pred, ms = 20000) {
  const deadline = Date.now() + ms;
  let last = null;
  while (Date.now() < deadline) {
    last = await feed(page);
    if (pred(last)) return last;
    await pokeLive(page);
    await page.waitForTimeout(400);
  }
  throw new Error(`feed wait: ${JSON.stringify(last)?.slice(0, 400)}`);
}

function isOverviewPath(url) {
  const p = new URL(url).pathname.replace(/\/$/, "") || "/";
  return p === OVERVIEW;
}

async function waitOverview(page, ms = 20000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (isOverviewPath(page.url())) {
      const tab = page.getByTestId("project-tab-overview");
      if (await tab.count()) {
        const active = await tab.getAttribute("data-active");
        if (active === "true") return page.url();
      }
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`expected Overview ${OVERVIEW}, got ${page.url()}`);
}

async function addVince(page) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.getByTestId("add-member").click();
  const dialog = page.getByTestId("add-member-dialog");
  await dialog.waitFor({ timeout: 8000 });
  await dialog.locator('select[name="user_id"]').selectOption(VINCE_ID);
  await dialog.locator('select[name="project_role"]').selectOption("viewer");
  await page.getByTestId("add-member-submit").click();
  await dialog.waitFor({ state: "hidden", timeout: 15000 });
}

async function removeVince(page) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const row = page
    .locator('[data-testid="project-team-row"]', { hasText: "Vince Viewer" })
    .first();
  if ((await row.count()) === 0) return false;
  const memberId = await row.getAttribute("data-member-id");
  await row.getByTestId(`team-member-menu-${memberId}`).click();
  await page.getByTestId(`team-member-menu-${memberId}-delete`).click();
  const confirm = page.getByRole("dialog");
  await confirm.getByRole("button", { name: /^(Delete|Remove me)$/ }).click();
  await confirm.waitFor({ state: "hidden", timeout: 15000 });
  return true;
}

const browser = await chromium.launch({ headless: true });
const authorCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const recipientCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const author = await authorCtx.newPage();
const recipient = await recipientCtx.newPage();
const result = {
  ok: false,
  outDir: OUT_DIR,
  overviewHref: OVERVIEW,
  checks: [],
  shots: {},
  health: null,
  sql: {},
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await unlock("d3serv@outlook.com");
  await unlock("viewer@pm-tu.local");

  const membersBefore = await sql(
    `SELECT user_id, user_name FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.membersBefore = membersBefore;
  const vinceOnTeam = membersBefore.some((m) => m.user_id === VINCE_ID);

  for (const p of [author, recipient]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }
  await login(author, "d3serv@outlook.com", "Password1");
  await login(recipient, "viewer@pm-tu.local", "Password123!");
  await recipient.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });

  if (vinceOnTeam) await removeVince(author);

  const since = new Date(Date.now() - 5000).toISOString();
  await addVince(author);
  const loaded = await waitUnread(recipient, (d) =>
    (d.items ?? []).some((n) => n.event_key === "member.added" && !n.read_at)
  );
  const addedItem = (loaded.items ?? []).find(
    (n) => n.event_key === "member.added" && !n.read_at
  );
  check(
    result,
    "member-added-href-overview",
    addedItem?.href === OVERVIEW,
    addedItem?.href
  );

  await pokeLive(recipient);
  const addToast = recipient
    .locator("[data-sonner-toast], .mention-toast")
    .filter({ hasText: "added you" });
  await addToast.first().waitFor({ timeout: 12000 });
  const toastOpen = addToast
    .getByTestId("notification-toast-open")
    .or(addToast.getByRole("button", { name: /open/i }))
    .first();
  if ((await toastOpen.count()) > 0) {
    await toastOpen.click({ force: true });
  } else {
    await addToast.first().click();
  }
  const toastUrl = await waitOverview(recipient);
  check(result, "toast-open-overview", isOverviewPath(toastUrl), toastUrl);
  await shot(recipient, result, "team-add-overview.png");

  await recipient.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await pokeLive(recipient);
  const inboxRow = recipient
    .locator('[data-testid="inbox-item"]')
    .filter({ hasText: "added you" })
    .first();
  await inboxRow.waitFor({ timeout: 15000 });
  await inboxRow.getByTestId("inbox-open").click();
  const inboxUrl = await waitOverview(recipient);
  check(result, "inbox-open-overview", isOverviewPath(inboxUrl), inboxUrl);

  await recipient.goto(`${BASE}/projects`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await recipient.getByRole("button", { name: /Notifications/ }).click();
  const bellItem = recipient
    .locator('[data-testid="notification-bell-item"]')
    .filter({ hasText: "added you" })
    .first();
  await bellItem.waitFor({ timeout: 8000 });
  await bellItem.click();
  const bellUrl = await waitOverview(recipient);
  check(result, "bell-open-overview", isOverviewPath(bellUrl), bellUrl);

  const added = await sql(
    `SELECT user_id, href, title FROM notifications
     WHERE event_key = 'member.added' AND created_at >= $1
     ORDER BY created_at DESC`,
    [since]
  );
  result.sql.memberAdded = added;
  check(
    result,
    "sql-member-added-href",
    added.length > 0 && added.every((r) => r.href === OVERVIEW),
    added.map((r) => r.href)
  );

  await removeVince(author);
  const removed = await sql(
    `SELECT user_id, href, title FROM notifications
     WHERE event_key = 'member.removed' AND created_at >= $1
     ORDER BY created_at DESC`,
    [since]
  );
  result.sql.memberRemoved = removed;
  check(result, "remove-notifies", removed.length > 0, removed.length);
  check(
    result,
    "sql-member-removed-href",
    removed.length > 0 && removed.every((r) => r.href === OVERVIEW),
    removed.map((r) => r.href)
  );

  const membersAfter = await sql(
    `SELECT user_id FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  const beforeIds = new Set(
    membersBefore.filter((m) => m.user_id !== VINCE_ID).map((m) => m.user_id)
  );
  const afterIds = new Set(membersAfter.map((m) => m.user_id));
  check(
    result,
    "team-restored",
    [...beforeIds].every((id) => afterIds.has(id)) &&
      [...afterIds].every((id) => beforeIds.has(id)) &&
      !afterIds.has(VINCE_ID)
  );

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack || err);
} finally {
  try {
    await removeVince(author);
  } catch (restoreErr) {
    result.restoreError = String(restoreErr?.stack || restoreErr);
  }
  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
}

if (!result.ok) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
