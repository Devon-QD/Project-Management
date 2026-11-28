/**
 * QA: live Postgres must not gain QSL- / CAP- / CMU- / DEMO projects on
 * rebuild, restart, or feature QA. Wizard create of those codes must fail.
 * Login: d3serv@outlook.com / Password1 (MFA off).
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/no-sample-seed.png");
const JSON_OUT =
  process.env.NO_SAMPLE_JSON ?? path.join(STORE, "media/no-sample-seed.json");
const TRY_CODE = `QSL-NOSAMPLE`;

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

async function sampleProjectRows(client) {
  const { rows } = await client.query(
    `SELECT id, code, name, deleted_at
       FROM projects
      WHERE code ~* '^(QSL|CAP|CMU|DEMO)([_-].*)?$'
      ORDER BY code`
  );
  return rows;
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
  sqlBefore: [],
  sqlAfter: [],
  visibleCodes: [],
  refused: false,
  refuseText: "",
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
  result.unlock = await unlock("d3serv@outlook.com");
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  if (!result.health?.ok) throw new Error(`health not ok: ${JSON.stringify(result.health)}`);
  if (result.health.persistence?.backend !== "postgres") {
    throw new Error(`expected postgres backend: ${JSON.stringify(result.health.persistence)}`);
  }
  result.sqlBefore = await sampleProjectRows(pool);

  await login(page, "d3serv@outlook.com", "Password1");

  await page.goto(`${BASE}/projects/new`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByText("Custom / blank", { exact: true }).click();
  await page
    .locator("div.grid.gap-4:not(.hidden)")
    .getByRole("button", { name: /^Continue$/i })
    .click();
  await page.locator("#name").fill("Should not insert sample");
  await page.locator("#code").fill(TRY_CODE);
  await page
    .locator("div.grid.gap-4:not(.hidden)")
    .getByRole("button", { name: /^Continue$/i })
    .click();
  await page.getByRole("button", { name: /^New project$/i }).click();
  const err = page.locator("p.text-destructive");
  await err.first().waitFor({ timeout: 15000 });
  result.refuseText = ((await err.first().textContent()) ?? "").trim();
  result.refused =
    /refusing sample\/qa project code/i.test(result.refuseText) &&
    !page.url().includes("/dashboard");
  if (!result.refused) {
    throw new Error(
      `QSL create was not refused: url=${page.url()} text=${result.refuseText}`
    );
  }

  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page
    .locator('[data-testid="projects-list-row"]')
    .first()
    .waitFor({ timeout: 20000 });
  result.visibleCodes = await page
    .locator("[data-project-code]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-project-code") ?? "")
    );
  const visibleSample = result.visibleCodes.filter((c) =>
    /^(QSL|CAP|CMU|DEMO)([_-].*)?$/i.test(c)
  );
  result.visibleSample = visibleSample;
  await page.screenshot({ path: SHOT, fullPage: false });

  result.sqlAfter = await sampleProjectRows(pool);
  const added = result.sqlAfter
    .map((r) => r.code)
    .filter((c) => !result.sqlBefore.some((b) => b.code === c));
  result.addedSampleCodes = added;
  if (added.length) {
    throw new Error(`sample projects inserted: ${added.join(", ")}`);
  }
  if (result.sqlAfter.some((r) => r.code === TRY_CODE && !r.deleted_at)) {
    throw new Error(`${TRY_CODE} landed in Postgres`);
  }

  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  try {
    await page.screenshot({ path: SHOT, fullPage: false });
  } catch {
    // best effort
  }
} finally {
  await browser.close();
  await pool.end();
}

fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
