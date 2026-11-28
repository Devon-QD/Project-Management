/**
 * QA: CHAG-01 procurement lists only live packages (no leftover QA / deleted).
 * Login: d3serv@outlook.com / Password1 (MFA off). No sample insert.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/stale-procurement-packages.png");
const JSON_OUT =
  process.env.STALE_PKG_JSON ??
  path.join(STORE, "media/stale-procurement-packages.json");
const PROJECT = "00000000-0000-4000-8000-000000000501";
const QA_TITLE = /^QA\b/i;

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envFile = path.join(ROOT, ".env.postgres");
  if (!fs.existsSync(envFile)) throw new Error("DATABASE_URL missing");
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^DATABASE_URL=(.*)$/);
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, "");
  }
  throw new Error("DATABASE_URL missing");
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
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

const result = {
  ok: false,
  shot: SHOT,
  health: null,
  sqlLive: [],
  sqlDeleted: [],
  sqlOnDeletedProjects: [],
  visibleTitles: [],
  errors: [],
};

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), max: 1 });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await page.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
  document.documentElement.classList.add("dark");
  document.documentElement.classList.remove("light");
});

try {
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
  const client = await pool.connect();
  try {
    result.sqlLive = (
      await client.query(
        `SELECT id, title, deleted_at
           FROM procurement_packages
          WHERE project_id = $1
            AND deleted_at IS NULL
          ORDER BY created_at`,
        [PROJECT]
      )
    ).rows;
    result.sqlDeleted = (
      await client.query(
        `SELECT id, title, deleted_at
           FROM procurement_packages
          WHERE project_id = $1
            AND deleted_at IS NOT NULL
          ORDER BY created_at`,
        [PROJECT]
      )
    ).rows;
    result.sqlOnDeletedProjects = (
      await client.query(
        `SELECT pkg.id, pkg.title, p.code, p.deleted_at AS project_deleted_at
           FROM procurement_packages pkg
           JOIN projects p ON p.id = pkg.project_id
          WHERE p.deleted_at IS NOT NULL
            AND pkg.deleted_at IS NULL`
      )
    ).rows;
  } finally {
    client.release();
  }

  const leftoverLive = result.sqlLive.filter((r) => QA_TITLE.test(r.title));
  if (leftoverLive.length) {
    throw new Error(
      `SQL still has live QA packages on CHAG-01: ${leftoverLive.map((r) => r.title).join(", ")}`
    );
  }
  const jetty = result.sqlLive.filter((r) =>
    /jetty structural steel/i.test(r.title)
  );
  if (jetty.length !== 1) {
    throw new Error(
      `expected 1 live Jetty structural steel package, got ${JSON.stringify(result.sqlLive)}`
    );
  }
  result.unlock = await unlock("d3serv@outlook.com");
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page, "d3serv@outlook.com", "Password1");

  await page.goto(`${BASE}/projects/${PROJECT}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("heading", { name: /Jetty structural steel/i }).waitFor({
    timeout: 20000,
  });

  const aside = page.locator("aside");
  result.visibleTitles = (await aside.locator("button").allTextContents())
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((t) => t.replace(/\s+(ITT|RFP|RFQ|direct|other).*$/i, "").trim());
  const qaVisible = result.visibleTitles.filter((t) => QA_TITLE.test(t));
  if (qaVisible.length) {
    throw new Error(`page still lists QA packages: ${JSON.stringify(qaVisible)}`);
  }
  if (!result.visibleTitles.some((t) => /jetty structural steel/i.test(t))) {
    throw new Error(
      `page missing Jetty structural steel: ${JSON.stringify(result.visibleTitles)}`
    );
  }

  await page.screenshot({ path: SHOT, fullPage: false });
  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  await page.screenshot({ path: SHOT, fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  await pool.end();
}

fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });
fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
