/**
 * QA: Viewer "Read only" sits in the compact project header row.
 * Adds Vince as viewer on CHAG-01, screenshots, restores team.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/viewer-banner");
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
    if (!pathname.startsWith("/login")) return;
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
  if (
    (await page
      .locator('[data-testid="project-team-row"]', { hasText: "Vince Viewer" })
      .count()) > 0
  ) {
    return;
  }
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
const result = { ok: false, outDir: OUT_DIR, checks: [], shots: {}, health: null };

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await unlock("d3serv@outlook.com");
  await unlock("viewer@pm-tu.local");
  const membersBefore = await sql(
    `SELECT user_id FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );

  for (const p of [admin, vince]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }
  await login(admin, "d3serv@outlook.com", "Password1");
  await login(vince, "viewer@pm-tu.local", "Password123!");
  await addVince(admin);

  await vince.goto(`${BASE}/projects/${PROJECT_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const banner = vince.getByTestId("project-acl-readonly");
  await banner.waitFor({ timeout: 20000 });
  const header = vince.getByTestId("project-workspace-header");
  const bannerBox = await banner.boundingBox();
  const headerBox = await header.boundingBox();
  const details = vince.getByRole("heading", { name: "Details" });
  await details.waitFor({ timeout: 10000 });
  const detailsBox = await details.boundingBox();
  check(result, "banner-in-header", Boolean(bannerBox && headerBox), {
    banner: bannerBox,
    header: headerBox,
  });
  check(
    result,
    "banner-vertically-in-header",
    Boolean(
      bannerBox &&
        headerBox &&
        bannerBox.y >= headerBox.y - 2 &&
        bannerBox.y + bannerBox.height <= headerBox.y + headerBox.height + 4
    ),
    { banner: bannerBox, header: headerBox }
  );
  check(
    result,
    "details-not-shifted-left-of-header",
    Boolean(detailsBox && headerBox && detailsBox.x >= headerBox.x - 2),
    { detailsX: detailsBox?.x, headerX: headerBox?.x }
  );
  await shot(vince, result, "overview-banner.png");

  await vince.goto(`${BASE}/projects/${PROJECT_ID}/tasks`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await vince.getByTestId("project-acl-readonly").waitFor({ timeout: 15000 });
  await shot(vince, result, "tasks-banner.png");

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
