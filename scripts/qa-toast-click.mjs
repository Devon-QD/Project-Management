/**
 * QA: whole notification toast is the click target (mark-read + same href).
 * No separate Open button. Dismiss X does not mark-read.
 * Restores CHAG-01 extras.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/toast-click");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const VINCE_ID = "00000000-0000-4000-8000-000000000104";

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

async function addVince(page) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  if (
    (await page
      .locator('[data-testid="project-team-row"]', { hasText: "Vince Viewer" })
      .count()) > 0
  ) {
    return false;
  }
  await page.getByTestId("add-member").click();
  const dialog = page.getByTestId("add-member-dialog");
  await dialog.waitFor({ timeout: 8000 });
  await dialog.locator('select[name="user_id"]').selectOption(VINCE_ID);
  await dialog.locator('select[name="project_role"]').selectOption("viewer");
  await page.getByTestId("add-member-submit").click();
  await dialog.waitFor({ state: "hidden", timeout: 15000 });
  return true;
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
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await unlock("d3serv@outlook.com");
  await unlock("viewer@pm-tu.local");

  const membersBefore = await sql(
    `SELECT user_id FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );

  for (const p of [author, recipient]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }
  await login(author, "d3serv@outlook.com", "Password1");
  await login(recipient, "viewer@pm-tu.local", "Password123!");
  await recipient.goto(`${BASE}/projects`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await recipient.evaluate((id) => {
    localStorage.setItem(
      `pm-tu:mention-toasted:${id}`,
      new Date().toISOString()
    );
  }, VINCE_ID);
  await recipient.reload({ waitUntil: "domcontentloaded" });

  if (membersBefore.some((m) => m.user_id === VINCE_ID)) {
    await removeVince(author);
  }
  const since = new Date(Date.now() - 3000).toISOString();
  await addVince(author);

  const loaded = await waitUnread(recipient, (d) =>
    (d.items ?? []).some(
      (n) => n.event_key === "member.added" && !n.read_at && n.created_at >= since
    )
  );
  const addedItem = (loaded.items ?? []).find(
    (n) => n.event_key === "member.added" && !n.read_at && n.created_at >= since
  );
  check(result, "member-added-unread", Boolean(addedItem), addedItem?.id);

  await pokeLive(recipient);
  const addToast = recipient
    .locator("[data-testid='notification-toast'], [data-sonner-toast], .mention-toast")
    .filter({ hasText: "added you" })
    .first();
  await addToast.waitFor({ timeout: 12000 });
  const openBtn = addToast.getByRole("button", { name: /^Open$/ });
  check(result, "no-open-button", (await openBtn.count()) === 0);
  const closeBtn = addToast.locator("[data-close-button]");
  check(result, "has-dismiss-x", (await closeBtn.count()) === 1);
  const hit = addToast.getByTestId("notification-toast-open");
  check(result, "has-toast-hit", (await hit.count()) === 1);
  await shot(recipient, result, "toast-clickable.png");

  await closeBtn.click();
  await recipient.waitForTimeout(800);
  check(
    result,
    "dismiss-x-does-not-mark-read",
    (await sqlReadAt(addedItem.id)) == null,
    addedItem.id
  );
  await shot(recipient, result, "after-dismiss-x.png");

  const clickSince = new Date().toISOString();
  await removeVince(author);
  await addVince(author);
  const clickFeed = await waitUnread(recipient, (d) =>
    (d.items ?? []).some(
      (n) =>
        n.event_key === "member.added" &&
        !n.read_at &&
        n.created_at >= clickSince
    )
  );
  const clickItem = (clickFeed.items ?? []).find(
    (n) =>
      n.event_key === "member.added" &&
      !n.read_at &&
      n.created_at >= clickSince
  );
  check(result, "second-add-unread", Boolean(clickItem), clickItem?.id);
  await pokeLive(recipient);
  const clickToast = recipient
    .locator("[data-testid='notification-toast'], [data-sonner-toast], .mention-toast")
    .filter({ hasText: "added you" })
    .first();
  await clickToast.waitFor({ timeout: 12000 });
  await shot(recipient, result, "before-toast-click.png");
  await clickToast.click();
  const readAt = await (async () => {
    const deadline = Date.now() + 8000;
    let last = null;
    while (Date.now() < deadline) {
      last = await sqlReadAt(clickItem.id);
      if (last) return last;
      await new Promise((r) => setTimeout(r, 300));
    }
    return last;
  })();
  check(result, "toast-click-marks-read", Boolean(readAt), clickItem.id);
  const deadline = Date.now() + 12000;
  let landed = recipient.url();
  while (Date.now() < deadline) {
    landed = recipient.url();
    if (landed.includes(`/projects/${PROJECT_ID}`)) break;
    await recipient.waitForTimeout(200);
  }
  check(
    result,
    "toast-click-opens-href",
    new URL(landed).pathname === `/projects/${PROJECT_ID}`,
    landed
  );
  await shot(recipient, result, "after-toast-click.png");

  await removeVince(author);
  const membersAfter = await sql(
    `SELECT user_id FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  check(
    result,
    "vince-not-left-on-team",
    !membersAfter.some((m) => m.user_id === VINCE_ID),
    membersAfter.map((m) => m.user_id)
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
