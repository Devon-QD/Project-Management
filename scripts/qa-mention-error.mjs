/**
 * QA: Site Staff Member can @mention on a task they do not own.
 * Must not crash the page with digest 77247056 (tasks.edit).
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/mention-error");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const TASK_ID = "b8b90c1c-0b46-4007-9a78-ac18cbd42ef5";
const SARA_ID = "00000000-0000-4000-8000-000000000103";
const MARKER = `QA mention ${Date.now()}`;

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
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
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
  await unlock("site@pm-tu.local");
  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await login(page, "site@pm-tu.local", "Password123!");

  const task = await sql(
    `SELECT id, assignee_id FROM tasks WHERE id = $1 AND deleted_at IS NULL`,
    [TASK_ID]
  );
  check(result, "task-exists", task.length === 1);
  check(
    result,
    "task-not-saras",
    task[0].assignee_id !== SARA_ID,
    task[0].assignee_id
  );

  await page.goto(`${BASE}/projects/${PROJECT_ID}/tasks?task=${TASK_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const comment = page.getByRole("combobox", { name: "Comment" });
  await comment.waitFor({ timeout: 20000 });
  await page
    .locator('[role="dialog"] .overflow-y-auto')
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  await comment.click();
  await comment.pressSequentially("@Kevin", { delay: 40 });
  const option = page
    .getByTestId("mention-option")
    .filter({ hasText: /Kevin/i })
    .first();
  await option.waitFor({ timeout: 8000 });
  await option.click();
  await comment.pressSequentially(` ${MARKER}`, { delay: 20 });
  await shot(page, result, "before-post.png");
  await page.getByRole("button", { name: "Post" }).click();

  const posted = page.locator("li").filter({ hasText: MARKER });
  await posted.waitFor({ timeout: 15000 });
  const body = await page.locator("body").innerText();
  check(result, "no-digest-ref", !/77247056/.test(body));
  check(result, "no-error-page", !/Something broke/i.test(body));
  check(
    result,
    "comment-form-stays",
    (await page.getByTestId("task-comment-form").count()) === 1
  );
  check(
    result,
    "mention-posted",
    (await posted.getByText("Kevin Ramdial").count()) >= 1
  );
  await page
    .locator('[role="dialog"] .overflow-y-auto')
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  await shot(page, result, "after-post.png");

  const saved = await sql(
    `SELECT body, author_id FROM task_comments
     WHERE task_id = $1 AND body LIKE $2
     ORDER BY created_at DESC LIMIT 1`,
    [TASK_ID, `%${MARKER}%`]
  );
  check(
    result,
    "comment-in-sql",
    saved[0]?.author_id === SARA_ID,
    saved[0]?.author_id ?? "missing"
  );
  check(
    result,
    "mention-token-stored",
    /@\[Kevin Ramdial\]\(00000000-0000-4000-8000-000000000102\)/.test(
      saved[0]?.body ?? ""
    ),
    saved[0]?.body ?? ""
  );

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack || err);
  try {
    await shot(page, result, "failure.png");
  } catch {
    /* ignore */
  }
} finally {
  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
}

if (!result.ok) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
