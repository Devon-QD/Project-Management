/**
 * QA: procurement UX — collapsed create, one progress bar, accordion,
 * Basic default, package filter, empty state. No sample insert.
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
const OUT = path.join(STORE, "media/procurement-ux");
const CHAG = "00000000-0000-4000-8000-000000000501";
const PRJ003 = "19265c93-b88d-402f-8837-986c93d5bc04";
const PRJ007 = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const REPAIR = "3b31b769-41ed-4777-b142-52d9a13ec803";

function loadDatabaseUrl() {
  const envFile = path.join(ROOT, ".env.postgres");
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
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

function shot(name) {
  return path.join(OUT, name);
}

const result = {
  ok: false,
  health: null,
  sqlRepairProjectId: null,
  chag: {},
  prj003: {},
  prj007: {},
  shots: {},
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
  fs.mkdirSync(OUT, { recursive: true });
  const client = await pool.connect();
  try {
    const row = (
      await client.query(
        `SELECT id, title, project_id FROM procurement_packages WHERE id = $1`,
        [REPAIR]
      )
    ).rows[0];
    result.sqlRepairProjectId = row?.project_id ?? null;
  } finally {
    client.release();
  }
  if (result.sqlRepairProjectId !== PRJ003) {
    throw new Error(
      `REPAIR MOBILE project_id ${result.sqlRepairProjectId}, expected ${PRJ003}`
    );
  }

  result.unlock = await unlock("d3serv@outlook.com");
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page, "d3serv@outlook.com", "Password1");

  await page.goto(`${BASE}/projects/${CHAG}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("procurement-kpis").waitFor({ timeout: 20000 });
  await page.getByTestId("package-tracker").waitFor({ timeout: 15000 });

  result.chag.createFormVisible = await page
    .getByTestId("create-package-form")
    .isVisible()
    .catch(() => false);
  result.chag.newPackage = await page.getByTestId("new-package").count();
  result.chag.kpiTiles = await page.locator("[data-slot='kpi-tile']").count();
  result.chag.view = await page.getByTestId("package-tracker").getAttribute("data-view");
  result.chag.openPhases = await page.locator('[data-testid^="phase-panel-"][data-open="true"]').evaluateAll(
    (els) => els.map((el) => el.getAttribute("data-testid"))
  );
  result.chag.completeCues = await page
    .locator('[data-testid^="phase-complete-badge-"]')
    .allTextContents();
  result.chag.search = await page.getByTestId("package-search").count();
  result.chag.titles = (
    await page.getByTestId("package-list").locator("button").allTextContents()
  ).map((t) => t.replace(/\s+/g, " ").trim());
  result.chag.dateInputs = await page.locator('input[type="date"]').count();

  if (result.chag.createFormVisible) {
    throw new Error("create form should start collapsed on CHAG-01");
  }
  if (result.chag.kpiTiles > 0) {
    throw new Error(`KPI tiles still present: ${result.chag.kpiTiles}`);
  }
  if (result.chag.view !== "basic") {
    throw new Error(`expected Basic view, got ${result.chag.view}`);
  }
  if (result.chag.titles.some((t) => /repair mobile/i.test(t))) {
    throw new Error("CHAG-01 still lists REPAIR MOBILE");
  }
  if (!result.chag.titles.some((t) => /jetty structural steel/i.test(t))) {
    throw new Error("CHAG-01 missing Jetty");
  }

  await page.getByTestId("procurement-kpis").scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot("chag-01.png"), fullPage: false });
  result.shots.chag01 = shot("chag-01.png");

  await page.getByTestId("new-package").first().click();
  await page.getByTestId("create-package-form").waitFor({ timeout: 8000 });
  result.chag.createFormAfterClick = true;
  await page.getByTestId("create-package-form").scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot("chag-01-create.png"), fullPage: false });
  result.shots.chag01Create = shot("chag-01-create.png");
  await page.getByTestId("cancel-new-package").click();
  await page
    .getByTestId("create-package-form")
    .waitFor({ state: "hidden", timeout: 8000 });

  await page.getByTestId("package-search").fill("zzz-no-match");
  result.chag.filterEmpty = (
    await page.getByTestId("package-list").innerText()
  ).includes("No matching");
  await page.screenshot({ path: shot("chag-01-filter.png"), fullPage: false });
  result.shots.chag01Filter = shot("chag-01-filter.png");
  await page.getByTestId("package-search").fill("");
  if (!result.chag.filterEmpty) {
    throw new Error("filter did not hide Jetty");
  }

  await page.getByTestId("package-card-menu").click();
  await page.getByTestId("package-view-advanced").click();
  await page.waitForTimeout(300);
  result.chag.viewAfterAdvanced = await page
    .getByTestId("package-tracker")
    .getAttribute("data-view");
  if (result.chag.viewAfterAdvanced !== "advanced") {
    throw new Error("Advanced via ⋮ did not switch view");
  }
  await page.getByTestId("package-card-menu").click();
  await page.getByTestId("package-view-basic").click();

  await page.goto(`${BASE}/projects/${PRJ003}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByText("REPAIR MOBILE", { exact: false }).first().waitFor({
    timeout: 20000,
  });
  result.prj003.titles = (
    await page.getByTestId("package-list").locator("button").allTextContents()
  ).map((t) => t.replace(/\s+/g, " ").trim());
  result.prj003.createCollapsed = !(await page
    .getByTestId("create-package-form")
    .isVisible()
    .catch(() => false));
  result.prj003.view = await page.getByTestId("package-tracker").getAttribute("data-view");
  if (!result.prj003.titles.some((t) => /repair mobile/i.test(t))) {
    throw new Error("PRJ-003 missing REPAIR MOBILE");
  }
  await page.screenshot({ path: shot("prj-003.png"), fullPage: false });
  result.shots.prj003 = shot("prj-003.png");

  await page.goto(`${BASE}/projects/${PRJ007}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("procurement-empty").waitFor({ timeout: 20000 });
  result.prj007.empty = true;
  result.prj007.kpiBar = await page.getByTestId("procurement-kpis").count();
  result.prj007.createCollapsed = !(await page
    .getByTestId("create-package-form")
    .isVisible()
    .catch(() => false));
  result.prj007.newPackage = await page.getByTestId("new-package").count();
  if (!result.prj007.createCollapsed) {
    throw new Error("empty project showed create form");
  }
  if (result.prj007.kpiBar) {
    throw new Error("empty project still showed a progress bar");
  }
  await page.screenshot({ path: shot("prj-007-empty.png"), fullPage: false });
  result.shots.prj007Empty = shot("prj-007-empty.png");

  const artDir = path.join(
    STORE,
    "artifacts/cursor/stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/media/procurement-ux"
  );
  fs.mkdirSync(artDir, { recursive: true });
  for (const file of fs.readdirSync(OUT).filter((f) => f.endsWith(".png"))) {
    fs.copyFileSync(path.join(OUT, file), path.join(artDir, file));
  }

  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  await page.screenshot({ path: shot("failure.png"), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  await pool.end();
}

fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
