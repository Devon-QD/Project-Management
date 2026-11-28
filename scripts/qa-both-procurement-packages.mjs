/**
 * QA: CHAG-01 procurement left panel lists both live packages.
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
const SHOT = path.join(STORE, "media/both-procurement-packages.png");
const ARTIFACT = path.join(
  STORE,
  "artifacts/cursor/stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/media/both-procurement-packages.png"
);
const JSON_OUT = path.join(STORE, "media/both-procurement-packages.json");
const PROJECT = "00000000-0000-4000-8000-000000000501";
const EXPECTED = [
  /jetty structural steel/i,
  /repair mobile/i,
];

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
  visibleTitles: [],
  kpi: null,
  errors: [],
};

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), max: 1 });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1100 },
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
        `SELECT id, title, method, status, deleted_at
           FROM procurement_packages
          WHERE project_id = $1
            AND deleted_at IS NULL
          ORDER BY title`,
        [PROJECT]
      )
    ).rows;
  } finally {
    client.release();
  }

  if (result.sqlLive.length !== 2) {
    throw new Error(
      `expected 2 live CHAG-01 packages, got ${JSON.stringify(result.sqlLive)}`
    );
  }
  for (const re of EXPECTED) {
    if (!result.sqlLive.some((r) => re.test(r.title))) {
      throw new Error(
        `SQL missing ${re}: ${JSON.stringify(result.sqlLive.map((r) => r.title))}`
      );
    }
  }

  result.unlock = await unlock("d3serv@outlook.com");
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page, "d3serv@outlook.com", "Password1");

  await page.goto(`${BASE}/projects/${PROJECT}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByText("REPAIR MOBILE", { exact: false }).first().waitFor({
    timeout: 20000,
  });
  await page.getByText("Jetty structural steel package", { exact: false }).first().waitFor({
    timeout: 10000,
  });

  const aside = page.locator("aside").filter({ hasText: /^Packages/i }).first();
  result.visibleTitles = (await aside.locator("button").allTextContents())
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  result.kpi = (
    (await page.locator("text=/\\d+ packages?/").first().textContent()) ?? ""
  ).trim();

  for (const re of EXPECTED) {
    if (!result.visibleTitles.some((t) => re.test(t))) {
      throw new Error(
        `left panel missing ${re}: ${JSON.stringify(result.visibleTitles)}`
      );
    }
  }
  if (result.visibleTitles.length !== 2) {
    throw new Error(
      `expected 2 left-panel packages, got ${JSON.stringify(result.visibleTitles)}`
    );
  }
  if (!/2 packages/.test(result.kpi)) {
    throw new Error(`expected KPI 2 packages, got ${JSON.stringify(result.kpi)}`);
  }

  await aside.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const el = document.querySelector("aside");
    el?.scrollIntoView({ block: "center", inline: "nearest" });
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT, fullPage: false });
  fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
  fs.copyFileSync(SHOT, ARTIFACT);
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
