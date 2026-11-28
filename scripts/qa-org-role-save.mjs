/**
 * QA: org role on Settings → Users needs explicit Save.
 * Changing the select without Save does not persist. Save does.
 * Restores Vince Viewer.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/org-role-save");
const VINCE_EMAIL = "viewer@pm-tu.local";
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

async function sqlRole() {
  const rows = await sql(
    `SELECT role_name FROM users WHERE id = $1 OR email = $2 LIMIT 1`,
    [VINCE_ID, VINCE_EMAIL]
  );
  return rows[0]?.role_name ?? null;
}

async function waitSqlRole(want, ms = 8000) {
  const deadline = Date.now() + ms;
  let last = null;
  while (Date.now() < deadline) {
    last = await sqlRole();
    if (last === want) return last;
    await new Promise((r) => setTimeout(r, 250));
  }
  return last;
}

async function openVince(page) {
  await page.goto(`${BASE}/admin/users`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const row = page.getByTestId(`user-row-${VINCE_EMAIL}`);
  await row.waitFor({ timeout: 15000 });
  await row.click();
  await page.getByTestId("user-role-select").waitFor({ timeout: 8000 });
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const page = await context.newPage();
const result = { ok: false, outDir: OUT_DIR, checks: [], shots: {}, health: null };

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await unlock("d3serv@outlook.com");
  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await login(page, "d3serv@outlook.com", "Password1");

  const before = await sqlRole();
  check(result, "vince-starts-viewer", before === "Viewer", before);

  await openVince(page);
  const select = page.getByTestId("user-role-select");
  const save = page.getByTestId("user-role-save");
  check(result, "save-disabled-when-clean", await save.isDisabled());
  check(
    result,
    "one-save-on-card",
    (await page
      .getByTestId("users-edit-panel")
      .getByRole("button", { name: /^Save$/ })
      .count()) === 1
  );
  await shot(page, result, "role-select-with-save.png");

  await select.selectOption("Site Staff");
  check(result, "save-enabled-when-dirty", await save.isEnabled());
  await shot(page, result, "role-dirty-unsaved.png");

  await page.reload({ waitUntil: "domcontentloaded" });
  await openVince(page);
  check(
    result,
    "unsaved-select-did-not-persist",
    (await select.inputValue()) === "Viewer" && (await sqlRole()) === "Viewer"
  );

  await select.selectOption("Site Staff");
  await save.click();
  await page.getByRole("status").filter({ hasText: "Role updated" }).waitFor({
    timeout: 10000,
  });
  check(
    result,
    "saved-sql-site-staff",
    (await waitSqlRole("Site Staff")) === "Site Staff"
  );
  await shot(page, result, "role-saved.png");

  await page.waitForTimeout(1500);
  await select.selectOption("Viewer");
  await page.getByTestId("user-role-save").click();
  await page.getByRole("status").filter({ hasText: "Role updated to Viewer" }).waitFor({
    timeout: 10000,
  });
  await shot(page, result, "role-restored.png");

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack || err);
} finally {
  try {
    await sql(
      `UPDATE users SET role_name = 'Viewer', role_id = '00000000-0000-4000-8000-000000000015'
       WHERE id = $1`,
      [VINCE_ID]
    );
  } catch {
    /* restore best-effort */
  }

  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
}

if (!result.ok) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
