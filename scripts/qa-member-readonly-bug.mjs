/**
 * QA: org Viewer added as project Member can comment/edit.
 * Team Viewer stays read-only. Restores Vince off CHAG-01.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/member-readonly-bug");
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

async function addVince(page, role) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.getByTestId("add-member").click();
  const dialog = page.getByTestId("add-member-dialog");
  await dialog.waitFor({ timeout: 8000 });
  await dialog.locator('select[name="user_id"]').selectOption(VINCE_ID);
  await dialog.locator('select[name="project_role"]').selectOption(role);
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

async function openTask(page, taskId) {
  await page.goto(`${BASE}/projects/${PROJECT_ID}/tasks?task=${taskId}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.getByTestId("project-workspace-header").waitFor({ timeout: 20000 });
}

const browser = await chromium.launch({ headless: true });
const kevinCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const vinceCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const kevin = await kevinCtx.newPage();
const vince = await vinceCtx.newPage();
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
  await unlock("viewer@pm-tu.local");

  const membersBefore = await sql(
    `SELECT user_id, user_name, project_role FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.membersBefore = membersBefore;
  check(
    result,
    "vince-not-member-start",
    !membersBefore.some((m) => m.user_id === VINCE_ID)
  );

  const tasks = await sql(
    `SELECT id FROM tasks WHERE project_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [PROJECT_ID]
  );
  check(result, "has-task", tasks.length > 0);
  const taskId = tasks[0].id;

  for (const p of [kevin, vince]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }
  await login(kevin, "pm@pm-tu.local", "Password123!");
  await login(vince, "viewer@pm-tu.local", "Password123!");

  await addVince(kevin, "member");
  const asMember = await sql(
    `SELECT project_role FROM project_members WHERE project_id = $1 AND user_id = $2`,
    [PROJECT_ID, VINCE_ID]
  );
  check(
    result,
    "vince-added-as-member",
    asMember[0]?.project_role === "member",
    asMember[0]?.project_role ?? "missing"
  );
  await shot(kevin, result, "kevin-added-vince-member.png");

  await vince.goto(`${BASE}/projects/${PROJECT_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await vince.getByTestId("project-workspace-header").waitFor({ timeout: 20000 });
  check(
    result,
    "member-no-header-readonly",
    (await vince.getByTestId("project-acl-readonly").count()) === 0
  );
  await shot(vince, result, "vince-member-overview.png");

  await openTask(vince, taskId);
  await vince.getByTestId("task-comment-form").waitFor({ timeout: 20000 });
  await vince
    .locator('[role="dialog"] .overflow-y-auto')
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  check(
    result,
    "member-has-comment-form",
    (await vince.getByTestId("task-comment-form").count()) === 1
  );
  check(
    result,
    "member-no-comment-readonly",
    (await vince.getByTestId("task-comment-readonly").count()) === 0
  );
  check(
    result,
    "member-has-comment-input",
    (await vince.getByRole("combobox", { name: "Comment" }).count()) === 1
  );
  await shot(vince, result, "vince-member-can-comment.png");

  await removeVince(kevin);
  await addVince(kevin, "viewer");
  const asViewer = await sql(
    `SELECT project_role FROM project_members WHERE project_id = $1 AND user_id = $2`,
    [PROJECT_ID, VINCE_ID]
  );
  check(
    result,
    "vince-added-as-viewer",
    asViewer[0]?.project_role === "viewer",
    asViewer[0]?.project_role ?? "missing"
  );

  await vince.goto(`${BASE}/projects/${PROJECT_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await vince.getByTestId("project-acl-readonly").waitFor({ timeout: 20000 });
  check(
    result,
    "team-viewer-header-readonly",
    (await vince.getByTestId("project-acl-readonly").count()) === 1
  );
  await shot(vince, result, "vince-team-viewer-overview.png");

  await openTask(vince, taskId);
  await vince.getByTestId("task-comment-readonly").waitFor({ timeout: 20000 });
  await vince
    .locator('[role="dialog"] .overflow-y-auto')
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  check(
    result,
    "team-viewer-no-comment-form",
    (await vince.getByTestId("task-comment-form").count()) === 0
  );
  await shot(vince, result, "vince-team-viewer-readonly.png");

  await removeVince(kevin);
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
  try {
    await removeVince(kevin);
  } catch (restoreErr) {
    result.restoreError = String(restoreErr?.stack || restoreErr);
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
