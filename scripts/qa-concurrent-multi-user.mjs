/** Two concurrent users, one project: procurement PR + tasks write, both persist. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";
import pg from "pg";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/concurrent-multi-user");
/** Existing live project (CHAG-01). Do not create QSL-/CAP-/CMU-/DEMO projects. */
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const STAMP = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const PR_TITLE = `CMU-PR ${STAMP}`;
const TASK_TITLE = `CMU-TASK ${STAMP}`;

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envFile = path.join(ROOT, ".env.postgres");
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^DATABASE_URL=(.*)$/);
    if (m) return m[1].trim();
  }
  throw new Error("DATABASE_URL missing");
}

const result = {
  ok: false,
  health: null,
  prTitle: PR_TITLE,
  taskTitle: TASK_TITLE,
  sql: null,
  checks: [],
  shots: [],
};

function check(name, ok, detail) {
  result.checks.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function unlock(email) {
  const token = fs.readFileSync(path.join(ROOT, ".data/backup.token"), "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const procCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const adminCtx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const procPage = await procCtx.newPage();
const adminPage = await adminCtx.newPage();

try {
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check("health_ok", result.health?.ok === true, JSON.stringify(result.health));
  check(
    "backend_postgres",
    result.health?.persistence?.backend === "postgres" &&
      result.health?.persistence?.sql_sot === true,
    JSON.stringify(result.health?.persistence)
  );
  check(
    "persistence_ok",
    result.health?.persistence?.status === "ok" &&
      result.health?.persistence?.failing_rows === 0,
    JSON.stringify(result.health?.persistence)
  );

  const u1 = await unlock("d3serv@outlook.com");
  const u2 = await unlock("pm@pm-tu.local");
  check("unlock_d3serv", u1.status === 200, JSON.stringify(u1));
  check("unlock_pm", u2.status === 200, JSON.stringify(u2));

  await login(procPage, "d3serv@outlook.com", "Password1");
  await login(adminPage, "pm@pm-tu.local", "Password123!");
  check("login_d3serv", !procPage.url().includes("/login"), procPage.url());
  check("login_pm", !adminPage.url().includes("/login"), adminPage.url());

  await Promise.all([
    procPage.goto(`${BASE}/procurement/requests`, { waitUntil: "domcontentloaded" }),
    adminPage.goto(`${BASE}/projects/${DEMO_PROJECT}/tasks`, {
      waitUntil: "domcontentloaded",
    }),
  ]);

  await procPage.locator("#pr-project").selectOption(DEMO_PROJECT);
  await procPage.locator('input[name="title"]').fill(PR_TITLE);
  await procPage.locator('input[name="description"]').fill("Concurrent office write");
  const costSelect = procPage.locator('select[name="cost_code_id"]');
  const costValue = await costSelect.locator("option:not([disabled])").first().getAttribute("value");
  if (costValue) await costSelect.selectOption(costValue);

  await adminPage.getByRole("button", { name: "New task" }).click();
  await adminPage.locator('form[aria-label="New task"] input[name="title"]').fill(TASK_TITLE);

  await Promise.all([
    procPage.getByRole("button", { name: "Submit PR" }).click(),
    adminPage.getByRole("button", { name: "Add task" }).click(),
  ]);

  await procPage.getByText(PR_TITLE).first().waitFor({ timeout: 20000 });
  await adminPage.getByRole("link", { name: TASK_TITLE }).waitFor({ timeout: 20000 });
  check("pr_visible_after_save", true, PR_TITLE);
  check("task_visible_after_save", true, TASK_TITLE);

  const shotProc = path.join(OUT, "procurement-pr.png");
  const shotTask = path.join(OUT, "admin-task.png");
  await procPage.screenshot({ path: shotProc, fullPage: false });
  await adminPage.screenshot({ path: shotTask, fullPage: false });
  result.shots.push(shotProc, shotTask);

  await Promise.all([procPage.reload(), adminPage.reload()]);
  await procPage.getByText(PR_TITLE).first().waitFor({ timeout: 20000 });
  await adminPage.getByRole("link", { name: TASK_TITLE }).waitFor({ timeout: 20000 });
  check("pr_survives_refresh", true, PR_TITLE);
  check("task_survives_refresh", true, TASK_TITLE);

  const shotProc2 = path.join(OUT, "procurement-pr-refresh.png");
  const shotTask2 = path.join(OUT, "admin-task-refresh.png");
  await procPage.screenshot({ path: shotProc2, fullPage: false });
  await adminPage.screenshot({ path: shotTask2, fullPage: false });
  result.shots.push(shotProc2, shotTask2);

  const pool = new pg.Pool({ connectionString: loadDatabaseUrl() });
  try {
    const pr = await pool.query(
      "SELECT id, title, project_id FROM purchase_requests WHERE title = $1",
      [PR_TITLE]
    );
    const task = await pool.query(
      "SELECT id, title, project_id FROM tasks WHERE title = $1 AND deleted_at IS NULL",
      [TASK_TITLE]
    );
    result.sql = {
      pr: pr.rows,
      task: task.rows,
    };
    check(
      "sql_pr",
      pr.rows.length === 1 && pr.rows[0].project_id === DEMO_PROJECT,
      JSON.stringify(pr.rows)
    );
    check(
      "sql_task",
      task.rows.length === 1 && task.rows[0].project_id === DEMO_PROJECT,
      JSON.stringify(task.rows)
    );
  } finally {
    await pool.end();
  }

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = err instanceof Error ? err.message : String(err);
  console.error(result.error);
  const failShot = path.join(OUT, "error.png");
  await procPage.screenshot({ path: failShot, fullPage: true }).catch(() => {});
  result.shots.push(failShot);
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: result.ok, checks: result.checks }, null, 2));
  process.exit(result.ok ? 0 : 1);
}
