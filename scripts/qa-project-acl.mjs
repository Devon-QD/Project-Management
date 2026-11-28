/**
 * QA project ACL: non-member 404 on CHAG-01; team Viewer read-only
 * (no comment/mention/add-member). Lists stay unfiltered. Restores team.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/project-acl");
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
const adminCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const vinceCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const admin = await adminCtx.newPage();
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
  await unlock("d3serv@outlook.com");
  await unlock("viewer@pm-tu.local");

  const membersBefore = await sql(
    `SELECT user_id, user_name FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.membersBefore = membersBefore;
  check(
    result,
    "vince-not-member",
    !membersBefore.some((m) => m.user_id === VINCE_ID)
  );

  const tasks = await sql(
    `SELECT id FROM tasks WHERE project_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [PROJECT_ID]
  );
  check(result, "has-task", tasks.length > 0);
  const taskId = tasks[0].id;

  for (const p of [admin, vince]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }
  await login(admin, "d3serv@outlook.com", "Password1");
  await login(vince, "viewer@pm-tu.local", "Password123!");

  const blocked = await vince.goto(`${BASE}/projects/${PROJECT_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  result.vinceNonMemberStatus = blocked?.status() ?? null;
  await vince.getByTestId("not-found").waitFor({ timeout: 15000 });
  check(
    result,
    "non-member-404",
    (await vince.getByRole("heading", { name: /page not found/i }).count()) > 0
  );
  await shot(vince, result, "non-member-blocked.png");

  await admin.goto(`${BASE}/projects/${PROJECT_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await admin.getByTestId("project-workspace-header").waitFor({ timeout: 20000 });
  check(
    result,
    "admin-bypass-in",
    (await admin.getByTestId("project-acl-readonly").count()) === 0
  );
  await shot(admin, result, "admin-still-in.png");

  await addVince(admin);
  await vince.goto(`${BASE}/projects/${PROJECT_ID}/tasks?task=${taskId}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await vince.getByTestId("project-acl-readonly").waitFor({ timeout: 20000 });
  await vince.getByTestId("task-comment-readonly").waitFor({ timeout: 20000 });
  check(
    result,
    "viewer-no-comment-form",
    (await vince.getByTestId("task-comment-form").count()) === 0
  );
  check(
    result,
    "viewer-no-mention",
    (await vince.getByRole("combobox", { name: "Comment" }).count()) === 0
  );
  await shot(vince, result, "viewer-readonly-mention.png");

  await vince.goto(`${BASE}/projects/${PROJECT_ID}/team`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  check(
    result,
    "viewer-no-add-member",
    (await vince.getByTestId("add-member").count()) === 0
  );
  await shot(vince, result, "viewer-team-readonly.png");

  await removeVince(admin);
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
