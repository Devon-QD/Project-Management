/**
 * QA: Portfolio merged into /projects.
 * One page: membership list, KPI filters, All/Active/Drafts/Completed, New project.
 * No Portfolio in sidebar. `/` redirects to `/projects`. Admin sees all.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/merge-portfolio");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const VINCE_ID = "00000000-0000-4000-8000-000000000104";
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

function assertSquare(name, radius) {
  const square = /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
  if (!square) throw new Error(`${name} radius ${radius} is not square`);
}

function contextOpts() {
  return {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  };
}

const browser = await chromium.launch({ headless: true });
const adminCtx = await browser.newContext(contextOpts());
const kevinCtx = await browser.newContext(contextOpts());
const vinceCtx = await browser.newContext(contextOpts());
const admin = await adminCtx.newPage();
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
  await unlock("d3serv@outlook.com");
  await unlock("pm@pm-tu.local");
  await unlock("viewer@pm-tu.local");

  for (const p of [admin, kevin, vince]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }

  await login(admin, "d3serv@outlook.com", "Password1");
  await login(kevin, "pm@pm-tu.local", "Password123!");
  await login(vince, "viewer@pm-tu.local", "Password123!");

  await admin.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await admin.getByRole("heading", { name: "Projects" }).waitFor({ timeout: 20000 });
  check(
    result,
    "slash-redirects-projects",
    new URL(admin.url()).pathname === "/projects",
    admin.url()
  );
  const portfolioNav = admin.getByRole("link", { name: "Portfolio", exact: true });
  check(result, "no-portfolio-sidebar", (await portfolioNav.count()) === 0);
  const projectsNav = admin.getByRole("link", { name: "Projects", exact: true });
  check(result, "projects-in-sidebar", (await projectsNav.count()) >= 1);
  await admin.getByTestId("portfolio-kpis").waitFor({ timeout: 10000 });
  for (const tab of ["all", "active", "drafts", "completed"]) {
    check(
      result,
      `status-tab-${tab}`,
      (await admin.getByTestId(`projects-status-${tab}`).count()) === 1
    );
  }
  check(
    result,
    "new-project-admin",
    (await admin.getByRole("link", { name: "New project" }).count()) === 1
  );

  const kpi = admin.getByTestId("portfolio-filter-all");
  const tableCard = admin.locator('[data-slot="page-shell"] [data-slot="card"]').first();
  const kpiRadius = await kpi.evaluate((el) => getComputedStyle(el).borderRadius);
  const cardRadius = await admin
    .locator("table")
    .first()
    .evaluate((el) => getComputedStyle(el.closest("[class]") ?? el).borderRadius);
  assertSquare("kpi", kpiRadius);
  result.radii = { kpi: kpiRadius, tableAncestor: cardRadius };
  check(result, "square-kpi", true, kpiRadius);

  const healthBadge = admin.locator('[data-testid="projects-list-row"] span').filter({
    hasText: /On track|At risk|Delayed|No data/,
  });
  check(result, "health-text", (await healthBadge.count()) >= 1);
  const healthIcon = healthBadge.first().locator("svg");
  check(result, "health-icon", (await healthIcon.count()) >= 1);

  const adminRows = admin.locator('[data-testid="projects-list-row"]');
  await adminRows.first().waitFor({ timeout: 10000 });
  const adminCount = await adminRows.count();
  check(result, "admin-sees-projects", adminCount >= 1, String(adminCount));
  await shot(admin, result, "admin-projects.png");

  const baseline = await adminRows.count();
  await admin.getByTestId("portfolio-filter-on-track").click();
  await admin.waitForTimeout(200);
  const filtered = await adminRows.count();
  check(result, "kpi-filter-narrows-or-equals", filtered <= baseline, `${filtered} <= ${baseline}`);
  await shot(admin, result, "admin-kpi-on-track.png");
  await admin.getByTestId("portfolio-filter-on-track").click();

  await admin.getByTestId("projects-status-active").click();
  await admin.waitForURL(/status=active/, { timeout: 10000 });
  await admin.getByRole("heading", { name: "Projects" }).waitFor();
  await shot(admin, result, "admin-status-active.png");
  await admin.getByTestId("projects-status-all").click();
  await admin.waitForURL((u) => u.pathname === "/projects" && !u.searchParams.get("status"), {
    timeout: 10000,
  });

  await kevin.goto(`${BASE}/projects`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await kevin.getByRole("heading", { name: "Projects" }).waitFor({ timeout: 20000 });
  const kevinRows = kevin.locator('[data-testid="projects-list-row"]');
  await kevinRows.first().waitFor({ timeout: 10000 });
  const kevinCount = await kevinRows.count();
  const kevinHasChag = await kevin
    .locator(`[data-testid="projects-list-row"][data-project-id="${PROJECT_ID}"]`)
    .count();
  check(result, "kevin-sees-chag", kevinHasChag === 1);
  check(
    result,
    "admin-sees-all-or-more",
    adminCount >= kevinCount,
    `admin ${adminCount} kevin ${kevinCount}`
  );
  check(
    result,
    "new-project-kevin",
    (await kevin.getByRole("link", { name: "New project" }).count()) === 1
  );
  await shot(kevin, result, "kevin-projects.png");

  await vince.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await vince.getByRole("heading", { name: "Projects" }).waitFor({ timeout: 20000 });
  check(
    result,
    "vince-lands-on-projects",
    new URL(vince.url()).pathname === "/projects",
    vince.url()
  );
  const vinceHasChag = await vince
    .locator(`[data-testid="projects-list-row"][data-project-id="${PROJECT_ID}"]`)
    .count();
  const vinceIsMember = await sql(
    `SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2`,
    [PROJECT_ID, VINCE_ID]
  );
  if (vinceIsMember.length === 0) {
    check(result, "vince-hides-chag", vinceHasChag === 0);
  }
  check(
    result,
    "no-portfolio-vince",
    (await vince.getByRole("link", { name: "Portfolio", exact: true }).count()) === 0
  );
  await shot(vince, result, "vince-projects.png");

  const shell = await admin.locator('[data-slot="app-shell"], aside.pm-sidebar').count();
  check(result, "appshell-present", shell >= 1);

  result.ok = result.checks.every((c) => c.ok);
  result.counts = { adminCount, kevinCount, kevinHasChag, vinceHasChag };
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack ?? err);
} finally {
  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
  console.log(
    JSON.stringify(
      { ok: result.ok, error: result.error, checks: result.checks, counts: result.counts },
      null,
      2
    )
  );
  if (!result.ok) process.exit(1);
}
