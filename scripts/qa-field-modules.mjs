/**
 * QA screenshots for field modules 1–6. No sample insert.
 * Login: d3serv@outlook.com / Password1 (MFA off). TLS off.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/field-modules");

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envFile = path.join(ROOT, ".env.postgres");
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^DATABASE_URL=(.*)$/);
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, "");
  }
  throw new Error("DATABASE_URL missing");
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
  const version =
    document.querySelector("[title^='v']")?.textContent ??
    [...document.querySelectorAll("span,small")].find((el) =>
      /^v?\d+\.\d+/.test((el.textContent ?? "").trim())
    )?.textContent ??
    null;
  return {
    path: location.pathname,
    title: document.title,
    h1: document.querySelector("h1")?.textContent?.trim() ?? null,
    version,
    diaryHint: (document.body.innerText ?? "").includes("not a task list"),
    fetchWeather: Boolean(
      [...document.querySelectorAll("button")].some((b) =>
        /fetch weather/i.test(b.textContent ?? "")
      )
    ),
    diaryPhotos: Boolean(document.querySelector("[data-testid='diary-photos']")),
    drawingRegister: Boolean(
      document.querySelector("[data-testid='drawing-register']")
    ),
    superseded: (document.body.innerText ?? "").includes("SUPERSEDED"),
    cashFlow: Boolean(document.querySelector("[data-testid='cash-flow-chart']")),
    qtyPlanned: Boolean(document.querySelector("[data-testid='qty-planned']")),
    punchSite: Boolean(document.querySelector("[data-testid='punch-site']")),
    fieldSiteNav: Boolean(document.querySelector("[data-testid='field-site-nav']")),
    myWorkRfi: Boolean(document.querySelector("[data-testid='my-work-rfi']")),
    myWorkSubmittal: Boolean(
      document.querySelector("[data-testid='my-work-submittal']")
    ),
    ballInCourt: Boolean(document.querySelector("[data-testid='ball-in-court']")),
    fieldHub: Boolean(document.querySelector("[data-testid='field-hub']")),
  };
}

async function shot(page, name, result) {
  const file = path.join(OUT, `${name}.png`);
  await page.waitForTimeout(350);
  await page.screenshot({ path: file, fullPage: true });
  result.shots[name] = file;
  result.inspect[name] = await page.evaluate(inspect);
  return file;
}

const result = {
  ok: false,
  health: null,
  project: null,
  shots: {},
  inspect: {},
  errors: [],
};

fs.mkdirSync(OUT, { recursive: true });

const client = new pg.Client({ connectionString: loadDatabaseUrl() });
await client.connect();
const { rows: projects } = await client.query(
  `SELECT id, code, name FROM projects
   WHERE deleted_at IS NULL
   ORDER BY CASE WHEN code = 'CHAG-01' THEN 0 ELSE 1 END, code
   LIMIT 1`
);
result.project = projects[0] ?? null;
await client.end();
if (!result.project) throw new Error("No live project to screenshot");
const pid = result.project.id;

const browser = await chromium.launch({ headless: true });
const desktop = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

try {
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(desktop, "d3serv@outlook.com", "Password1");
  await desktop.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await desktop.goto(`${BASE}/projects/${pid}/field`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByTestId("field-hub").waitFor({ timeout: 15000 });
  await shot(desktop, "field-hub", result);

  await desktop.goto(`${BASE}/projects/${pid}/field/daily-logs`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByTestId("diary-list").waitFor({ timeout: 15000 });
  await shot(desktop, "diary", result);

  await desktop.goto(`${BASE}/projects/${pid}/control?tab=rfis`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByLabel("Ball in court").first().waitFor({ timeout: 15000 });
  await shot(desktop, "control-rfis", result);

  await desktop.goto(`${BASE}/projects/${pid}/control?tab=submittals`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByLabel("Ball in court").first().waitFor({ timeout: 15000 });
  await shot(desktop, "control-submittals", result);

  await desktop.goto(`${BASE}/my-work`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByTestId("my-work-page").waitFor({ timeout: 15000 });
  await shot(desktop, "my-work", result);

  await desktop.goto(`${BASE}/projects/${pid}/documents?type=drawing`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByTestId("drawing-register").waitFor({ timeout: 15000 });
  await shot(desktop, "drawings", result);

  await desktop.goto(`${BASE}/projects/${pid}/schedule`, {
    waitUntil: "networkidle",
    timeout: 60000,
  });
  await desktop.waitForTimeout(800);
  const taskLink = desktop.locator("table a[href*='task=']").first();
  if (await taskLink.count()) {
    await taskLink.click();
    await desktop.getByTestId("qty-planned").waitFor({ timeout: 15000 });
  }
  await shot(desktop, "qty-progress", result);

  await desktop.goto(`${BASE}/projects/${pid}/budget`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await desktop.getByTestId("cash-flow-chart").waitFor({ timeout: 15000 });
  await shot(desktop, "cash-flow", result);

  await desktop.goto(`${BASE}/projects/${pid}/reports`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await shot(desktop, "reports", result);

  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  await login(mobile, "d3serv@outlook.com", "Password1");
  await mobile.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });
  await mobile.goto(`${BASE}/projects/${pid}/field/punch`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await mobile.getByTestId("punch-site").waitFor({ timeout: 15000 });
  await shot(mobile, "mobile-punch", result);

  await mobile.goto(`${BASE}/projects/${pid}/field/daily-logs?site=1`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await mobile.getByTestId("field-site-nav").waitFor({ timeout: 15000 });
  await shot(mobile, "mobile-diary", result);
  await mobile.close();

  result.ok = Boolean(
    result.health?.version &&
      result.inspect.diary?.diaryHint &&
      result.inspect.drawings?.drawingRegister &&
      result.inspect["cash-flow"]?.cashFlow &&
      result.inspect["mobile-punch"]?.punchSite &&
      result.inspect["mobile-diary"]?.fieldSiteNav
  );
  if (!result.ok) {
    result.errors.push("Required field-module markers missing on live pages");
  }
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await desktop.screenshot({
      path: path.join(OUT, "error.png"),
      fullPage: false,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
