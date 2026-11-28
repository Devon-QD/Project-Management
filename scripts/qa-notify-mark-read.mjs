/**
 * QA: click toast/bell/inbox/My Work marks read immediately; team add/remove
 * notifies remaining members. No sample rows. Restores CHAG-01 extras.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/notify-mark-read");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const VINCE_ID = "00000000-0000-4000-8000-000000000104";
const DEVON_ID = "00000000-0000-4000-8000-000000000105";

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

async function postMention(page, taskId) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/tasks?task=${taskId}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const comment = page.getByRole("combobox", { name: "Comment" });
  await comment.waitFor({ timeout: 20000 });
  await comment.click();
  await comment.pressSequentially("Please check @Vince Viewer", { delay: 20 });
  const listbox = page.getByRole("listbox", { name: "Mention a person" });
  try {
    await listbox.waitFor({ state: "visible", timeout: 6000 });
    await listbox.getByRole("option").filter({ hasText: "Vince Viewer" }).first().click();
  } catch {
    await page.evaluate(() => {
      const form = document
        .querySelector('textarea[aria-label="Comment"]')
        ?.closest("form");
      const hidden = form?.querySelector('input[name="body"]');
      if (!form || !hidden) throw new Error("comment form missing");
      hidden.value =
        "Please check @[Vince Viewer](00000000-0000-4000-8000-000000000104)";
    });
  }
  await page.getByRole("button", { name: /^Post$/ }).click();
  await page.waitForTimeout(2000);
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

async function sqlReadAt(id) {
  const rows = await sql(`SELECT read_at FROM notifications WHERE id = $1`, [id]);
  return rows[0]?.read_at ?? null;
}

async function waitSqlRead(id, ms = 8000) {
  const deadline = Date.now() + ms;
  let last = null;
  while (Date.now() < deadline) {
    last = await sqlReadAt(id);
    if (last) return last;
    await new Promise((r) => setTimeout(r, 400));
  }
  return last;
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

  const tasks = await sql(
    `SELECT id FROM tasks WHERE project_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [PROJECT_ID]
  );
  check(result, "has-task", tasks.length > 0);
  const taskId = tasks[0].id;
  const membersBefore = await sql(
    `SELECT user_id, user_name FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.membersBefore = membersBefore;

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

  for (let i = 0; i < 4; i++) await postMention(author, taskId);
  const loaded = await waitUnread(
    recipient,
    (d) => (d.items ?? []).filter((n) => !n.read_at).length >= 4
  );
  const unreadBefore = loaded.items.filter((n) => !n.read_at);
  result.unreadBefore = unreadBefore.length;
  await pokeLive(recipient);
  await recipient
    .locator("[data-sonner-toast], .mention-toast")
    .filter({ hasText: "mentioned you" })
    .first()
    .waitFor({ timeout: 12000 })
    .catch(() => {});
  await shot(recipient, result, "before-unread.png");

  const toastId = unreadBefore[0].id;
  const toastOpen = recipient
    .locator("[data-sonner-toast], .mention-toast")
    .filter({ hasText: "mentioned you" })
    .first();
  await toastOpen.click();
  check(result, "toast-open-sql-read", Boolean(await waitSqlRead(toastId)), toastId);
  await recipient.goto(`${BASE}/inbox`, { waitUntil: "domcontentloaded" });
  await pokeLive(recipient);
  await shot(recipient, result, "after-toast-open.png");

  await recipient.getByRole("button", { name: /Notifications/ }).click();
  const bellItem = recipient
    .locator('[data-testid="notification-bell-item"][data-read="0"]')
    .first();
  await bellItem.waitFor({ timeout: 8000 });
  const bellHref = await feed(recipient);
  const bellUnread = (bellHref.items ?? []).find((n) => !n.read_at);
  check(result, "bell-has-unread", Boolean(bellUnread));
  await shot(recipient, result, "before-bell-click.png");
  await bellItem.click();
  check(
    result,
    "bell-click-sql-read",
    Boolean(await waitSqlRead(bellUnread.id)),
    bellUnread.id
  );

  await recipient.goto(`${BASE}/inbox`, { waitUntil: "domcontentloaded" });
  await pokeLive(recipient);
  const unreadInboxRow = recipient.locator(
    '[data-testid="inbox-item"][data-read="0"]'
  );
  await unreadInboxRow.first().waitFor({ timeout: 15000 });
  const inboxFeed = await feed(recipient);
  const inboxUnread = (inboxFeed.items ?? []).find((n) => !n.read_at);
  check(result, "inbox-has-unread", Boolean(inboxUnread));
  await shot(recipient, result, "before-inbox-open.png");
  await unreadInboxRow.first().getByTestId("inbox-open").click();
  check(
    result,
    "inbox-open-sql-read",
    Boolean(await waitSqlRead(inboxUnread.id)),
    inboxUnread.id
  );
  await recipient.goto(`${BASE}/inbox`, { waitUntil: "domcontentloaded" });
  const afterOpen = recipient.locator(
    `[data-testid="inbox-item"][data-read="1"]`
  );
  check(result, "inbox-shows-read", (await afterOpen.count()) >= 1);
  await shot(recipient, result, "after-inbox-open.png");

  await recipient.goto(`${BASE}/my-work`, { waitUntil: "domcontentloaded" });
  const unreadWork = recipient.locator(
    '[data-testid="my-work-notification"][data-read="0"]'
  );
  await unreadWork.first().waitFor({ timeout: 20000 });
  const mwFeed = await feed(recipient);
  const mwUnread = (mwFeed.items ?? []).find((n) => !n.read_at);
  check(result, "my-work-has-unread", Boolean(mwUnread));
  await shot(recipient, result, "before-my-work-click.png");
  await unreadWork.first().getByTestId("my-work-notification-open").click();
  check(
    result,
    "my-work-click-sql-read",
    Boolean(await waitSqlRead(mwUnread.id)),
    mwUnread.id
  );
  await shot(recipient, result, "after-my-work-click.png");

  const since = new Date(Date.now() - 120000).toISOString();
  await addVince(author);
  await recipient.goto(`${BASE}/projects`, { waitUntil: "domcontentloaded" });
  await waitUnread(recipient, (d) =>
    (d.items ?? []).some((n) => n.event_key === "member.added" && !n.read_at)
  );
  const addToast = recipient
    .locator("[data-sonner-toast], .mention-toast")
    .filter({ hasText: "added you" });
  await addToast.first().waitFor({ timeout: 10000 }).catch(() => {});
  await shot(recipient, result, "member-added-toast.png");

  const added = await sql(
    `SELECT user_id, title FROM notifications
     WHERE event_key = 'member.added' AND created_at >= $1
     ORDER BY created_at DESC`,
    [since]
  );
  result.sql.memberAdded = added;
  const addedUsers = new Set(added.map((r) => r.user_id));
  check(result, "add-notifies-vince", addedUsers.has(VINCE_ID));
  check(result, "add-skips-actor", !addedUsers.has(DEVON_ID), [...addedUsers]);
  const remaining = membersBefore
    .map((m) => m.user_id)
    .filter((id) => id !== DEVON_ID);
  const teammatesNotified = remaining.filter((id) => addedUsers.has(id));
  check(
    result,
    "add-notifies-remaining-team",
    teammatesNotified.length >= 1,
    { remaining, notified: [...addedUsers] }
  );

  await removeVince(author);
  const removed = await sql(
    `SELECT user_id, title FROM notifications
     WHERE event_key = 'member.removed' AND created_at >= $1
     ORDER BY created_at DESC`,
    [since]
  );
  result.sql.memberRemoved = removed;
  const removedUsers = new Set(removed.map((r) => r.user_id));
  check(result, "remove-notifies-vince", removedUsers.has(VINCE_ID));
  check(result, "remove-skips-actor", !removedUsers.has(DEVON_ID));
  check(
    result,
    "remove-notifies-remaining-team",
    remaining.some((id) => removedUsers.has(id)),
    [...removedUsers]
  );

  const membersAfter = await sql(
    `SELECT user_id FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  const beforeIds = new Set(membersBefore.map((m) => m.user_id));
  const afterIds = new Set(membersAfter.map((m) => m.user_id));
  check(
    result,
    "team-restored",
    [...beforeIds].every((id) => afterIds.has(id)) &&
      [...afterIds].every((id) => beforeIds.has(id))
  );

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack || err);
} finally {
  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
}

if (!result.ok) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
