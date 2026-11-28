/**
 * QA: whole inbox row is the click target (mark-read + route).
 * No Open / per-row Mark read. Mark all read stays.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/inbox-click");
const KEVIN_ID = "00000000-0000-4000-8000-000000000102";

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

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const page = await ctx.newPage();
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
  await unlock("pm@pm-tu.local");

  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await login(page, "pm@pm-tu.local", "Password123!");

  const unread = await sql(
    `SELECT id, href, event_key, read_at
     FROM notifications
     WHERE user_id = $1 AND read_at IS NULL
     ORDER BY created_at DESC
     LIMIT 5`,
    [KEVIN_ID]
  );
  check(result, "kevin-has-unread", unread.length > 0, String(unread.length));
  const target = unread[0];

  await page.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const unreadRow = page.locator('[data-testid="inbox-item"][data-read="0"]');
  await unreadRow.first().waitFor({ timeout: 20000 });

  const openLabel = page.getByRole("button", { name: /^Open$/ });
  check(result, "no-open-button", (await openLabel.count()) === 0);
  const markReadRow = page.getByRole("button", { name: /^Mark read$/ });
  check(result, "no-per-row-mark-read", (await markReadRow.count()) === 0);
  const markAll = page.getByRole("button", { name: /Mark all read/ });
  check(result, "has-mark-all-read", (await markAll.count()) === 1);
  await shot(page, result, "inbox-no-open.png");

  const hit = unreadRow.first().getByTestId("inbox-open");
  check(result, "row-is-hit-target", (await hit.count()) === 1);
  await shot(page, result, "before-row-click.png");

  await hit.click();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const pathName = new URL(page.url()).pathname;
    if (pathName !== "/inbox") break;
    await page.waitForTimeout(200);
  }
  const afterUrl = page.url();
  check(
    result,
    "row-click-routes",
    !afterUrl.replace(/\/$/, "").endsWith("/inbox"),
    afterUrl
  );
  await shot(page, result, "after-row-click.png");

  const marked = await sql(
    `SELECT read_at FROM notifications WHERE id = $1`,
    [target.id]
  );
  check(
    result,
    "row-click-marks-read",
    Boolean(marked[0]?.read_at),
    target.id
  );

  await page.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const stillMarkAll = page.getByRole("button", { name: /Mark all read/ });
  await stillMarkAll.waitFor({ timeout: 15000 });
  const readRow = page.locator(`[data-testid="inbox-item"][data-read="1"]`);
  check(result, "inbox-shows-read", (await readRow.count()) >= 1);
  await shot(page, result, "inbox-after-read.png");
  check(result, "mark-all-still-present", (await stillMarkAll.count()) === 1);

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack ?? err);
} finally {
  fs.writeFileSync(
    path.join(OUT_DIR, "qa.json"),
    JSON.stringify(result, null, 2)
  );
  await browser.close();
  console.log(
    JSON.stringify(
      { ok: result.ok, error: result.error, checks: result.checks },
      null,
      2
    )
  );
  if (!result.ok) process.exit(1);
}
