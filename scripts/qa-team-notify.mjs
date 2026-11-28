/**
 * QA mention toast/inbox + team-add notify on live :3000.
 * Login: d3serv@outlook.com / Password1. Recipient: Test User then Vince.
 * No sample/QA project rows. Restores CHAG-01 extra members it added.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/team-notify");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const TEST_USER_ID = "5d69f7f6-2529-4275-a29a-cb1ac4f9324e";
const VINCE_ID = "00000000-0000-4000-8000-000000000104";

function check(result, name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

function person(id, name) {
  return { id, name, token: `@[${name}](${id})` };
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
    const res = await client.query(text, values);
    return res.rows;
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
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathname.startsWith("/login")) return true;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) return false;
    }
    await page.waitForTimeout(200);
  }
  return false;
}

async function loginOrThrow(page, email, password) {
  const ok = await login(page, email, password);
  if (!ok) throw new Error(`login failed for ${email}`);
}

async function tryLogin(page, email, passwords) {
  for (const password of passwords) {
    await unlock(email);
    const ok = await login(page, email, password);
    if (ok) return password;
  }
  return null;
}

async function shot(page, result, name) {
  const file = path.join(OUT_DIR, name);
  await page.screenshot({ path: file, fullPage: false });
  const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
  result.shots[name] = { file, bytes };
  if (bytes < 1000) throw new Error(`screenshot tiny: ${file} (${bytes})`);
  return file;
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

async function waitFeed(page, pred, ms = 20000) {
  const deadline = Date.now() + ms;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(async () => {
      const res = await fetch("/api/notifications?limit=20", {
        cache: "no-store",
      });
      if (!res.ok) return { items: [], unread: 0, status: res.status };
      return res.json();
    });
    if (pred(last)) return last;
    await pokeLive(page);
    await page.waitForTimeout(400);
  }
  throw new Error(
    `feed wait failed: ${JSON.stringify(last)?.slice(0, 500)}`
  );
}

async function waitToast(page, needle, ms = 12000) {
  const toast = page
    .locator("[data-sonner-toast], .mention-toast, [data-sonner-toaster] li")
    .filter({ hasText: needle });
  await pokeLive(page);
  await toast.first().waitFor({ timeout: ms });
  return ((await toast.first().innerText()) ?? "").trim();
}

async function postMention(page, taskId, person) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/tasks?task=${taskId}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const comment = page.getByRole("combobox", { name: "Comment" });
  await comment.waitFor({ timeout: 20000 });
  await comment.click();
  await comment.pressSequentially(`Please check @${person.name}`, {
    delay: 25,
  });
  const listbox = page.getByRole("listbox", { name: "Mention a person" });
  try {
    await listbox.waitFor({ state: "visible", timeout: 8000 });
    await listbox
      .getByRole("option")
      .filter({ hasText: person.name })
      .first()
      .click();
  } catch {
    await page.evaluate((token) => {
      const form = document
        .querySelector('textarea[aria-label="Comment"]')
        ?.closest("form");
      const hidden = form?.querySelector('input[name="body"]');
      if (!form || !hidden) throw new Error("comment form missing");
      hidden.value = `Please check ${token}`;
    }, person.token);
  }
  await page.getByRole("button", { name: /^Post$/ }).click();
  await page.waitForTimeout(2500);
}

async function addMember(page, userId) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.getByTestId("add-member").click();
  const dialog = page.getByTestId("add-member-dialog");
  await dialog.waitFor({ timeout: 8000 });
  await dialog.locator('select[name="user_id"]').selectOption(userId);
  await dialog.locator('select[name="project_role"]').selectOption("viewer");
  await page.getByTestId("add-member-submit").click();
  await dialog.waitFor({ state: "hidden", timeout: 15000 });
}

async function removeNamedMember(page, name) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const row = page
    .locator('[data-testid="project-team-row"]', { hasText: name })
    .first();
  if ((await row.count()) === 0) return false;
  const memberId = await row.getAttribute("data-member-id");
  if (!memberId) return false;
  const menuBtn = row.getByTestId(`team-member-menu-${memberId}`);
  if ((await menuBtn.count()) === 0) return false;
  await menuBtn.click();
  const delItem = page.getByTestId(`team-member-menu-${memberId}-delete`);
  await delItem.waitFor({ timeout: 5000 });
  await delItem.click();
  const confirm = page.getByRole("dialog");
  await confirm.getByRole("heading", { name: /Remove / }).waitFor({
    timeout: 8000,
  });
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
  projectId: PROJECT_ID,
  checks: [],
  health: null,
  shots: {},
  sql: {},
  recipient: null,
  addedThenRemoved: null,
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.unlock = await unlock("d3serv@outlook.com");

  const tasks = await sql(
    `SELECT id, title FROM tasks
     WHERE project_id = $1 AND deleted_at IS NULL
     ORDER BY updated_at DESC NULLS LAST
     LIMIT 8`,
    [PROJECT_ID]
  );
  check(result, "has-task", tasks.length > 0, JSON.stringify(tasks.slice(0, 2)));
  const task = tasks[0];
  result.task = task;

  const membersBefore = await sql(
    `SELECT user_id, user_name, project_role FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.membersBefore = membersBefore;

  await author.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await recipient.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
  });

  await loginOrThrow(author, "d3serv@outlook.com", "Password1");

  const testUser = (
    await sql(`SELECT id, email, full_name, status FROM users WHERE id = $1`, [
      TEST_USER_ID,
    ])
  )[0];
  result.testUser = testUser
    ? { id: testUser.id, email: testUser.email, name: testUser.full_name }
    : null;

  let recipientEmail = testUser?.email ?? "test@mail.com";
  let recipientName = testUser?.full_name ?? "Test User";
  let recipientId = TEST_USER_ID;
  let usedPassword = await tryLogin(recipient, recipientEmail, [
    "Password123!",
    "Password1",
  ]);
  if (!usedPassword) {
    recipientEmail = "viewer@pm-tu.local";
    recipientName = "Vince Viewer";
    recipientId = VINCE_ID;
    usedPassword = await tryLogin(recipient, recipientEmail, ["Password123!"]);
    check(result, "recipient-login-fallback-vince", Boolean(usedPassword));
  } else {
    check(result, "recipient-login-test-user", true, recipientEmail);
  }
  result.recipient = {
    email: recipientEmail,
    name: recipientName,
    id: recipientId,
    passwordTried: usedPassword ? "ok" : "fail",
  };

  await recipient.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await recipient.waitForTimeout(1500);

  if (testUser) {
    await postMention(author, task.id, person(TEST_USER_ID, testUser.full_name));
    const testMentions = await sql(
      `SELECT id, notification_id FROM mentions WHERE mentioned_user_id = $1
       ORDER BY created_at DESC LIMIT 3`,
      [TEST_USER_ID]
    );
    const testNotes = await sql(
      `SELECT id, event_key, title FROM notifications WHERE user_id = $1
       ORDER BY created_at DESC LIMIT 5`,
      [TEST_USER_ID]
    );
    result.sql.testUserMentions = testMentions;
    result.sql.testUserNotifications = testNotes;
    check(
      result,
      "test-user-mention-sql",
      testMentions.length > 0 &&
        testNotes.some((n) => n.event_key === "mention.created"),
      JSON.stringify({
        mentions: testMentions.length,
        notices: testNotes.map((n) => n.event_key),
        title: testNotes[0]?.title ?? null,
      })
    );
  }

  await postMention(
    author,
    task.id,
    person(recipientId, recipientName)
  );
  const mentionFeed = await waitFeed(
    recipient,
    (data) =>
      (data.items ?? []).some(
        (n) =>
          n.event_key === "mention.created" && /mentioned you/i.test(n.title ?? "")
      )
  );
  result.mentionFeed = {
    unread: mentionFeed.unread,
    item: mentionFeed.items.find((n) => n.event_key === "mention.created"),
  };
  check(
    result,
    "mention-feed-api",
    Boolean(result.mentionFeed.item),
    result.mentionFeed.item?.title
  );
  let toastText = "";
  const existingToast = recipient
    .locator("[data-sonner-toast], .mention-toast, [data-sonner-toaster] li")
    .filter({ hasText: "mentioned you" });
  if (await existingToast.count()) {
    toastText = ((await existingToast.first().innerText()) ?? "").trim();
  } else {
    toastText = await waitToast(recipient, "mentioned you", 8000);
  }
  check(
    result,
    "mention-toast",
    /mentioned you/i.test(toastText),
    toastText.slice(0, 180)
  );
  await shot(recipient, result, "mention-toast.png");

  await recipient.getByRole("button", { name: /Notifications/ }).click();
  await recipient.getByRole("dialog", { name: "Notifications" }).waitFor({
    timeout: 8000,
  });
  const bellText = await recipient
    .getByRole("dialog", { name: "Notifications" })
    .innerText();
  check(
    result,
    "mention-bell",
    /mentioned you/i.test(bellText),
    bellText.slice(0, 240)
  );
  await shot(recipient, result, "mention-bell.png");

  await recipient.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await pokeLive(recipient);
  await recipient.getByText(/mentioned you/i).first().waitFor({ timeout: 20000 });
  const inboxText = await recipient.locator("body").innerText();
  check(
    result,
    "mention-inbox-logged-in",
    /mentioned you/i.test(inboxText),
    inboxText.slice(0, 240)
  );
  await shot(recipient, result, "mention-inbox.png");

  const mentionRows = await sql(
    `SELECT id, source_type, source_id, mentioned_user_id, notification_id
     FROM mentions
     WHERE mentioned_user_id = $1
     ORDER BY created_at DESC
     LIMIT 5`,
    [recipientId]
  );
  const noticeRows = await sql(
    `SELECT id, event_key, title, user_id
     FROM notifications
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 8`,
    [recipientId]
  );
  result.sql.mentions = mentionRows;
  result.sql.notifications = noticeRows;
  check(
    result,
    "mention-persisted-sql",
    mentionRows.length > 0 &&
      noticeRows.some((n) => n.event_key === "mention.created"),
    JSON.stringify({ mentions: mentionRows.length, notices: noticeRows.length })
  );

  await recipientCtx.clearCookies();
  await recipient.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await postMention(author, task.id, person(recipientId, recipientName));
  await loginOrThrow(recipient, recipientEmail, usedPassword);
  await recipient.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await pokeLive(recipient);
  await recipient.getByText(/mentioned you/i).first().waitFor({ timeout: 20000 });
  const loggedOutInbox = await recipient.locator("body").innerText();
  check(
    result,
    "mention-inbox-after-login",
    /mentioned you/i.test(loggedOutInbox),
    loggedOutInbox.slice(0, 240)
  );
  await shot(recipient, result, "mention-inbox-after-login.png");

  const onTeam = membersBefore.some((m) => m.user_id === recipientId);
  if (!onTeam) {
    await recipient.goto(`${BASE}/projects`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await recipient.waitForTimeout(1200);
    await addMember(author, recipientId);
    await waitFeed(recipient, (data) =>
      (data.items ?? []).some((n) => n.event_key === "member.added")
    );
    const addToast = await waitToast(recipient, "added you");
    check(
      result,
      "member-added-toast",
      /added you/i.test(addToast),
      addToast.slice(0, 180)
    );
    await shot(recipient, result, "member-added-toast.png");
    await recipient.goto(`${BASE}/inbox`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await pokeLive(recipient);
    await recipient.getByText(/added you/i).first().waitFor({ timeout: 20000 });
    const addInbox = await recipient.locator("body").innerText();
    check(
      result,
      "member-added-inbox",
      /added you/i.test(addInbox),
      addInbox.slice(0, 240)
    );
    await shot(recipient, result, "member-added-inbox.png");
    const addedSql = await sql(
      `SELECT id, event_key, title FROM notifications
       WHERE user_id = $1 AND event_key = 'member.added'
       ORDER BY created_at DESC LIMIT 3`,
      [recipientId]
    );
    result.sql.memberAdded = addedSql;
    check(result, "member-added-sql", addedSql.length > 0);

    await removeNamedMember(author, recipientName);
    result.addedThenRemoved = recipientName;
  } else {
    const other = (
      await sql(
        `SELECT id, full_name FROM users
         WHERE status = 'active' AND NOT (id = ANY($1::text[]))
         ORDER BY full_name
         LIMIT 1`,
        [membersBefore.map((m) => m.user_id)]
      )
    )[0];
    check(result, "spare-user-for-add", Boolean(other), other?.full_name);
    await addMember(author, other.id);
    await author.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
      waitUntil: "domcontentloaded",
    });
    await shot(author, result, "member-added-team.png");
    const addedSql = await sql(
      `SELECT id, event_key, title FROM notifications
       WHERE user_id = $1 AND event_key = 'member.added'
       ORDER BY created_at DESC LIMIT 3`,
      [other.id]
    );
    result.sql.memberAdded = addedSql;
    check(result, "member-added-sql", addedSql.length > 0, addedSql[0]?.title);
    await recipient.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await loginOrThrow(recipient, recipientEmail, usedPassword);
    await recipient.goto(`${BASE}/inbox`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await shot(recipient, result, "member-added-inbox.png");
    await removeNamedMember(author, other.full_name);
    result.addedThenRemoved = other.full_name;
  }

  const membersAfter = await sql(
    `SELECT user_id, user_name, project_role FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.membersAfter = membersAfter;
  const beforeIds = new Set(membersBefore.map((m) => m.user_id));
  const afterIds = new Set(membersAfter.map((m) => m.user_id));
  check(
    result,
    "team-restored",
    [...beforeIds].every((id) => afterIds.has(id)) &&
      [...afterIds].every((id) => beforeIds.has(id)),
    JSON.stringify({ before: membersBefore.length, after: membersAfter.length })
  );

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack || err);
} finally {
  fs.writeFileSync(
    path.join(OUT_DIR, "qa.json"),
    JSON.stringify(result, null, 2)
  );
  await browser.close();
}

if (!result.ok) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
