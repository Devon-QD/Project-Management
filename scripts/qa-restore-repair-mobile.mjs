/**
 * QA: REPAIR MOBILE is back on PRJ-003; CHAG-01 lists Jetty only.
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
const SHOT = path.join(STORE, "media/chag-01-jetty-only.png");
const ARTIFACT = path.join(
  STORE,
  "artifacts/cursor/stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/media/chag-01-jetty-only.png"
);
const JSON_OUT = path.join(STORE, "media/chag-01-jetty-only.json");
const CHAG = "00000000-0000-4000-8000-000000000501";
const PRJ003 = "19265c93-b88d-402f-8837-986c93d5bc04";
const PKG = "3b31b769-41ed-4777-b142-52d9a13ec803";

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

async function packageTitles(page) {
  const aside = page.locator("aside").filter({ hasText: /^Packages/i }).first();
  const titles = (await aside.locator("button").allTextContents())
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const kpi = (
    (await page.locator("text=/\\d+ packages?/").first().textContent()) ?? ""
  ).trim();
  return { titles, kpi };
}

const result = {
  ok: false,
  shot: SHOT,
  health: null,
  sqlPkg: null,
  sqlChag: [],
  sqlPrj: [],
  chagUi: null,
  prjUi: null,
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
    result.sqlPkg = (
      await client.query(
        `SELECT id, title, project_id, deleted_at FROM procurement_packages WHERE id = $1`,
        [PKG]
      )
    ).rows[0];
    result.sqlChag = (
      await client.query(
        `SELECT id, title, method, status, project_id
           FROM procurement_packages
          WHERE project_id = $1 AND deleted_at IS NULL
          ORDER BY title`,
        [CHAG]
      )
    ).rows;
    result.sqlPrj = (
      await client.query(
        `SELECT id, title, method, status, project_id
           FROM procurement_packages
          WHERE project_id = $1 AND deleted_at IS NULL
          ORDER BY title`,
        [PRJ003]
      )
    ).rows;
  } finally {
    client.release();
  }

  if (result.sqlPkg?.project_id !== PRJ003) {
    throw new Error(
      `SQL project_id is ${result.sqlPkg?.project_id}, expected ${PRJ003}`
    );
  }
  if (result.sqlChag.length !== 1 || !/jetty structural steel/i.test(result.sqlChag[0].title)) {
    throw new Error(`CHAG SQL unexpected: ${JSON.stringify(result.sqlChag)}`);
  }
  if (result.sqlPrj.length !== 1 || !/repair mobile/i.test(result.sqlPrj[0].title)) {
    throw new Error(`PRJ-003 SQL unexpected: ${JSON.stringify(result.sqlPrj)}`);
  }

  result.unlock = await unlock("d3serv@outlook.com");
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page, "d3serv@outlook.com", "Password1");

  await page.goto(`${BASE}/projects/${CHAG}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByText("Jetty structural steel package", { exact: false }).first().waitFor({
    timeout: 20000,
  });
  result.chagUi = await packageTitles(page);
  if (result.chagUi.titles.length !== 1) {
    throw new Error(`CHAG left panel: ${JSON.stringify(result.chagUi)}`);
  }
  if (!/jetty structural steel/i.test(result.chagUi.titles[0])) {
    throw new Error(`CHAG missing Jetty: ${JSON.stringify(result.chagUi)}`);
  }
  if (/repair mobile/i.test(result.chagUi.titles.join(" "))) {
    throw new Error(`CHAG still lists REPAIR MOBILE: ${JSON.stringify(result.chagUi)}`);
  }
  if (!/1 package/.test(result.chagUi.kpi)) {
    throw new Error(`CHAG KPI: ${JSON.stringify(result.chagUi.kpi)}`);
  }

  const aside = page.locator("aside").filter({ hasText: /^Packages/i }).first();
  await aside.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    document.querySelector("aside")?.scrollIntoView({ block: "center" });
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT, fullPage: false });
  fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
  fs.copyFileSync(SHOT, ARTIFACT);

  await page.goto(`${BASE}/projects/${PRJ003}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByText("REPAIR MOBILE", { exact: false }).first().waitFor({
    timeout: 20000,
  });
  result.prjUi = await packageTitles(page);
  if (!result.prjUi.titles.some((t) => /repair mobile/i.test(t))) {
    throw new Error(`PRJ-003 missing REPAIR MOBILE: ${JSON.stringify(result.prjUi)}`);
  }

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
