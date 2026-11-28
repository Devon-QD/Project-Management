/**
 * QA: deleted items must not leave ghost notifications on My Work or the bell.
 * Uses existing orphans only — no sample insert.
 * Login: d3serv@outlook.com / Password1 (MFA off).
 *
 *   DELETE_ALERTS_PHASE=before node scripts/qa-delete-alerts.mjs
 *   DELETE_ALERTS_PHASE=after  node scripts/qa-delete-alerts.mjs
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/delete-alerts");
const PHASE = process.env.DELETE_ALERTS_PHASE === "after" ? "after" : "before";

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envFile = path.join(ROOT, ".env.postgres");
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^DATABASE_URL=(.*)$/);
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, "");
  }
  throw new Error("DATABASE_URL missing");
}

async function countOrphans(client) {
  const { rows } = await client.query(`
    SELECT count(*)::int AS n
    FROM notifications n
    LEFT JOIN projects p ON p.id = n.project_id
    LEFT JOIN tasks t ON t.id = n.entity_id AND n.entity_type = 'task'
    WHERE (n.project_id IS NOT NULL AND (p.id IS NULL OR p.deleted_at IS NOT NULL))
       OR (n.entity_type = 'task' AND n.entity_id IS NOT NULL AND (t.id IS NULL OR t.deleted_at IS NOT NULL))
       OR (n.entity_type = 'project' AND n.entity_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM projects p2 WHERE p2.id = n.entity_id AND p2.deleted_at IS NULL
           ))
  `);
  return rows[0]?.n ?? 0;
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
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

function inspect() {
  const titles = [...document.querySelectorAll("[data-testid='my-work-notifications'] a")]
    .map((a) => (a.textContent ?? "").replace(/\s+/g, " ").trim());
  const badge = document.querySelector("[data-testid='notification-badge']");
  const panelTitles = [...document.querySelectorAll("[role='dialog'][aria-label='Notifications'] li")]
    .map((li) => (li.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return {
    path: location.pathname,
    myWorkTitles: titles,
    ghostOnMyWork: titles.some((t) => /CPL-|QA gaps import|Undo QA/i.test(t)),
    badge: badge?.textContent ?? null,
    bellTitles: panelTitles,
    ghostInBell: panelTitles.some((t) => /CPL-|QA gaps import|Undo QA/i.test(t)),
    sidebarVersion:
      document.querySelector("[title^='v']")?.textContent ??
      [...document.querySelectorAll("span,small")].find((el) =>
        /^v?\d+\.\d+/.test((el.textContent ?? "").trim())
      )?.textContent ??
      null,
  };
}

const result = {
  ok: false,
  phase: PHASE,
  health: null,
  dbOrphans: null,
  inspect: null,
  shots: {},
  errors: [],
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

try {
  fs.mkdirSync(OUT, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());

  const client = new pg.Client({ connectionString: loadDatabaseUrl() });
  await client.connect();
  result.dbOrphans = await countOrphans(client);
  await client.end();

  await login(page, "d3serv@outlook.com", "Password1");
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await page.goto(`${BASE}/my-work`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("my-work-page").waitFor({ timeout: 15000 });
  await page.waitForTimeout(400);
  const myWorkShot = path.join(OUT, `${PHASE}-my-work.png`);
  await page.screenshot({ path: myWorkShot, fullPage: true });
  result.shots.myWork = myWorkShot;

  await page.getByRole("button", { name: /notifications/i }).click();
  await page.waitForTimeout(600);
  const inspectData = await page.evaluate(inspect);
  result.inspect = inspectData;
  const bellShot = path.join(OUT, `${PHASE}-bell.png`);
  await page.screenshot({ path: bellShot, fullPage: false });
  result.shots.bell = bellShot;

  if (PHASE === "after") {
    if (inspectData.ghostOnMyWork) {
      throw new Error(`My Work still shows ghosts: ${inspectData.myWorkTitles.join(" | ")}`);
    }
    if (inspectData.ghostInBell) {
      throw new Error(`Bell still shows ghosts: ${inspectData.bellTitles.join(" | ")}`);
    }
    if (result.dbOrphans !== 0) {
      throw new Error(`DB still has ${result.dbOrphans} orphan notification(s)`);
    }
  }

  result.ok = true;
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await page.screenshot({
      path: path.join(OUT, `${PHASE}-error.png`),
      fullPage: false,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, `${PHASE}-qa.json`), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
