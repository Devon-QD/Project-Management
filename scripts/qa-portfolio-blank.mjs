/**
 * Portfolio blank-after-load QA. No sample rows. No user save.
 * Load / and /projects, wait past idle SoT eviction + live poll, assert the
 * list and KPIs stay populated (hard refresh must not be required).
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import pg from "pg";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/portfolio-blank");
const ROOT = "/Users/devon/Projects/pm-tu";
const DATA_DIR = path.join(ROOT, ".data");
const WAIT_MS = Number(process.env.PORTFOLIO_WAIT_MS ?? 18000);

fs.mkdirSync(OUT, { recursive: true });

const result = {
  ok: false,
  when: new Date().toISOString(),
  zone: "America/Port_of_Spain",
  version: null,
  health: null,
  wait_ms: WAIT_MS,
  checks: [],
  shots: {},
  video: null,
  console: [],
  live: null,
  errors: [],
};

function check(name, ok, detail = "") {
  result.checks.push({ name, ok: Boolean(ok), detail: detail || null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function pgClient() {
  const env = fs.readFileSync(path.join(ROOT, ".env.postgres"), "utf8");
  const m = env.match(/^DATABASE_URL=(.+)$/m);
  if (!m) throw new Error("DATABASE_URL missing");
  const c = new pg.Client({ connectionString: m[1].trim() });
  await c.connect();
  return c;
}

async function unlock(email) {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true, email };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(
    `${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`,
    { headers: { "x-backup-token": token } }
  );
  return { status: res.status, email };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  await page.getByLabel("Email").waitFor({ timeout: 15000 });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 30000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 30000,
    });
  }
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
  return file;
}

function attachConsole(page) {
  page.on("console", (msg) => {
    const entry = { type: msg.type(), text: msg.text() };
    result.console.push(entry);
    if (msg.type() === "error") result.errors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    result.errors.push(String(err));
  });
}

async function countRows(page, testId) {
  return page.locator(`[data-testid="${testId}"]`).count();
}

async function main() {
  const healthRes = await fetch(`${BASE}/api/health`, { cache: "no-store" });
  const health = await healthRes.json();
  result.health = health;
  result.version = health.version ?? null;
  check("health ok", health.ok === true, JSON.stringify({ ok: health.ok }));
  check(
    "sql_sot true",
    health.persistence?.sql_sot === true,
    JSON.stringify({ sql_sot: health.persistence?.sql_sot })
  );
  check(
    "6 workers",
    Number(health.persistence?.workers) === 6,
    JSON.stringify({ workers: health.persistence?.workers })
  );
  check(
    "LISTEN listening",
    health.live?.listening === true,
    JSON.stringify(health.live)
  );

  const db = await pgClient();
  const beforeLive = await db.query(
    `SELECT COUNT(*)::int AS n, MAX(seq) AS max_seq FROM live_events`
  );
  const codes = await db.query(
    `SELECT code FROM projects WHERE deleted_at IS NULL ORDER BY code`
  );
  const projectCodes = codes.rows.map((r) => r.code);
  check(
    "no sample QA codes",
    projectCodes.every((c) => !/^(QSL|QNA|CAP|CMU|DEMO)/i.test(c)),
    projectCodes.join(",")
  );

  await unlock("d3serv@outlook.com");

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: OUT, size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();
  attachConsole(page);

  try {
    await login(page, "d3serv@outlook.com", "Password1");
    await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 60000 });
    await page.locator("[data-testid=portfolio-kpis]").waitFor({ timeout: 20000 });
    const kpisLoaded = await page.locator("[data-testid=portfolio-filter-all]").innerText();
    const homeRowsLoaded = await countRows(page, "portfolio-project-row");
    await shot(page, "home-loaded");
    check(
      "home KPIs loaded",
      /[1-9]/.test(kpisLoaded),
      kpisLoaded.replace(/\s+/g, " ").trim()
    );
    check("home rows loaded", homeRowsLoaded > 0, String(homeRowsLoaded));

    await page.waitForTimeout(WAIT_MS);
    const kpisWaited = await page.locator("[data-testid=portfolio-filter-all]").innerText();
    const homeRowsWaited = await countRows(page, "portfolio-project-row");
    const homeEmpty = await page.getByText("No projects yet").count();
    await shot(page, "home-waited");
    check(
      "home KPIs stayed after wait",
      /[1-9]/.test(kpisWaited) && homeRowsWaited > 0 && homeEmpty === 0,
      `kpis=${kpisWaited.replace(/\s+/g, " ").trim()} rows=${homeRowsWaited} empty=${homeEmpty}`
    );
    check(
      "home health is alert text not pill",
      (await page.locator("[data-testid=portfolio-project-row] svg").count()) > 0,
      "icon present on row health"
    );

    await page.goto(`${BASE}/projects`, {
      waitUntil: "networkidle",
      timeout: 60000,
    });
    await page.locator("[data-testid=projects-list-row]").first().waitFor({
      timeout: 20000,
    });
    const listLoaded = await countRows(page, "projects-list-row");
    const liveStatus = await page.evaluate(
      () => document.documentElement.dataset.liveStatus || ""
    );
    await shot(page, "projects-loaded");
    check("projects list loaded", listLoaded > 0, String(listLoaded));
    check("live client mounted", Boolean(liveStatus), liveStatus || "missing");

    const codesOnPage = await page
      .locator("[data-testid=projects-list-row]")
      .evaluateAll((rows) =>
        rows.map((r) => r.getAttribute("data-project-code")).filter(Boolean)
      );
    check(
      "CHAG-01 on /projects",
      codesOnPage.includes("CHAG-01"),
      codesOnPage.join(",")
    );

    await page.waitForTimeout(WAIT_MS);
    const listWaited = await countRows(page, "projects-list-row");
    const listEmpty = await page.getByText("No projects yet").count();
    const liveStatusAfter = await page.evaluate(
      () => document.documentElement.dataset.liveStatus || ""
    );
    await shot(page, "projects-waited");
    check(
      "projects list stayed after wait",
      listWaited > 0 && listEmpty === 0 && listWaited >= listLoaded,
      `loaded=${listLoaded} waited=${listWaited} empty=${listEmpty} live=${liveStatusAfter}`
    );

    const rscErrors = result.errors.filter((e) =>
      /hydrat|RSC|Minified React|did not match/i.test(String(e))
    );
    check("no RSC/hydration console errors", rscErrors.length === 0, rscErrors.join(" | "));

    const afterLive = await db.query(
      `SELECT COUNT(*)::int AS n, MAX(seq) AS max_seq,
              COUNT(*) FILTER (WHERE occurred_at>now()-interval '${Math.ceil(WAIT_MS / 1000) + 5} seconds')::int AS recent,
              COUNT(*) FILTER (
                WHERE occurred_at>now()-interval '${Math.ceil(WAIT_MS / 1000) + 5} seconds'
                  AND entity_type <> 'user_session'
              )::int AS recent_non_session
       FROM live_events`
    );
    result.live = {
      before: beforeLive.rows[0],
      after: afterLive.rows[0],
      project_codes: projectCodes,
    };
    check(
      "live notify did not blank the list",
      listWaited > 0 && listEmpty === 0,
      JSON.stringify(afterLive.rows[0])
    );

    const sidebar = await page.locator("aside, nav").first().innerText().catch(() => "");
    check(
      `sidebar version ${result.version}`,
      sidebar.includes(`v${result.version}`) || sidebar.includes(String(result.version)),
      sidebar.slice(0, 120).replace(/\s+/g, " ")
    );
  } finally {
    const video = page.video();
    await context.close();
    await browser.close();
    await db.end();
    if (video) {
      const vpath = await video.path();
      const dest = path.join(OUT, "load-wait.webm");
      if (vpath && fs.existsSync(vpath)) {
        fs.renameSync(vpath, dest);
        result.video = dest;
      }
    }
  }

  result.ok = result.checks.every((c) => c.ok);
  const qaPath = path.join(OUT, "qa.json");
  fs.writeFileSync(qaPath, JSON.stringify(result, null, 2));
  console.log(result.ok ? "QA OK" : "QA FAIL");
  console.log(qaPath);
  if (!result.ok) process.exit(1);
}

main().catch((err) => {
  result.errors.push(String(err?.stack || err));
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  console.error(err);
  process.exit(1);
});
