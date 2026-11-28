/**
 * PM-TU functional QA stream (read-only navigation, single session).
 * Evidence: QA_MEDIA_DIR → functional-*.png
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const MEDIA =
  process.env.QA_MEDIA_DIR ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/qa-audit"
  );

const EMAIL = process.env.QA_EMAIL ?? "d3serv@outlook.com";
const PASSWORD = process.env.QA_PASSWORD ?? "Password1";
const MFA = process.env.QA_MFA ?? "123456";
const DEMO_PROJECT =
  process.env.QA_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";

const out = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  version: null,
  build: null,
  checks: [],
  consoleErrors: [],
  screenshots: [],
};

function record(id, status, detail, extra = {}) {
  out.checks.push({ id, status, detail, ...extra });
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill(MFA);
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });
}

async function shot(page, name) {
  const file = `functional-${name}.png`;
  const p = path.join(MEDIA, file);
  await page.screenshot({ path: p, fullPage: false });
  out.screenshots.push(file);
  return file;
}

fs.mkdirSync(MEDIA, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

page.on("console", (msg) => {
  if (msg.type() === "error") {
    out.consoleErrors.push(msg.text().slice(0, 400));
  }
});

try {
  const healthRes = await context.request.get(`${BASE}/api/health`);
  const health = await healthRes.json();
  out.version = health.version ?? null;
  out.build = health.build ?? null;

  await loginAdmin(page);
  await shot(page, "login-portfolio");

  // F-001: create task panel on project tasks page
  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/tasks`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForTimeout(400);
  const tasksTable = await page.locator("table").first().isVisible().catch(() => false);
  const newTaskBtn = page.getByRole("button", { name: /^New task$/i });
  const hasNewBtn = await newTaskBtn.isVisible().catch(() => false);
  if (hasNewBtn) {
    await newTaskBtn.click();
    await page.getByRole("form", { name: /^New task$/i }).waitFor({
      state: "visible",
      timeout: 8000,
    });
  }
  const createFormVisible = await page
    .getByRole("form", { name: /^New task$/i })
    .isVisible()
    .catch(() => false);
  const createOk = tasksTable && createFormVisible;
  record(
    "F-001",
    createOk ? "pass" : "fail",
    `tasks table=${tasksTable} newTaskBtn=${hasNewBtn} createForm=${createFormVisible}`,
    { route: `/projects/${DEMO_PROJECT}/tasks` }
  );
  await shot(page, "tasks-create-drawer");

  // F-002: directory list
  await page.goto(`${BASE}/directory`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const dirHeading = await page.getByRole("heading", { name: /^Directory$/i }).isVisible().catch(() => false);
  const dirRows = await page.locator("table tbody tr").count();
  const dirOk = dirHeading && dirRows > 0;
  record("F-002", dirOk ? "pass" : dirRows === 0 ? "partial" : "fail", `heading=${dirHeading} rows=${dirRows}`, {
    route: "/directory",
  });
  await shot(page, "directory-list");

  // F-003: procurement hub
  await page.goto(`${BASE}/procurement`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(500);
  const body = await page.locator("body").innerText();
  const procTitle = await page
    .getByRole("heading", { level: 1 })
    .first()
    .innerText()
    .catch(() => "");
  const hasHubSignal = /procurement|project hubs|purchase/i.test(body);
  const procOk =
    hasHubSignal &&
    !body.includes("Application error") &&
    !body.includes("Something went wrong");
  record("F-003", procOk ? "pass" : "fail", `title=${procTitle.slice(0, 80)} hubSignals=${hasHubSignal}`, {
    route: "/procurement",
  });
  await shot(page, "procurement-hub");

  // F-004: settings organization save (read-only; do not submit)
  await page.goto(`${BASE}/settings/organization`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const saveBtn = page.getByRole("button", { name: /Save organization settings/i });
  const saveVisible = await saveBtn.isVisible().catch(() => false);
  record("F-004", saveVisible ? "pass" : "fail", `saveButtonVisible=${saveVisible}`, {
    route: "/settings/organization",
  });
  await shot(page, "settings-org-save");

  const summaryPath = path.join(MEDIA, "functional-results.json");
  fs.writeFileSync(summaryPath, JSON.stringify(out, null, 2));
  const fail = out.checks.filter((c) => c.status === "fail").length;
  console.log(
    JSON.stringify(
      {
        ok: fail === 0,
        build: out.build,
        checks: out.checks,
        screenshots: out.screenshots,
        summaryPath,
      },
      null,
      2
    )
  );
  process.exitCode = fail > 0 ? 1 : 0;
} catch (e) {
  console.error(e);
  record("F-RUNNER", "fail", String(e?.message ?? e));
  process.exitCode = 1;
} finally {
  await browser.close();
}