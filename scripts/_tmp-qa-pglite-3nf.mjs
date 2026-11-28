/** QA walk after PGlite 3NF store cutover. AUTH_MODE=local, MFA off. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/pglite-3nf.png");
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const DATA_DIR = path.join(ROOT, ".data");

const result = {
  ok: false,
  out: OUT,
  health: null,
  unlock: null,
  loginSkippedMfa: null,
  loginLanded: null,
  loginHasQaCreds: null,
  unauth: [],
  routes: [],
  checks: [],
};

function check(name, ok, detail) {
  result.checks.push({ name, ok: Boolean(ok), detail: detail ?? null });
}

async function unlockD3serv() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  const onMfa = page.url().includes("/login/mfa");
  result.loginSkippedMfa = !onMfa;
  if (onMfa) {
    throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
  result.loginLanded = page.url();
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check("health_ok", result.health?.ok === true, JSON.stringify(result.health));
  check(
    "persistence_ok",
    result.health?.persistence?.status === "ok" &&
      result.health?.persistence?.failing_rows === 0,
    JSON.stringify(result.health?.persistence)
  );
  check(
    "version_161",
    result.health?.version === "1.0.61",
    result.health?.version
  );

  const envLocal = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
  check(
    "auth_mode_local",
    /AUTH_MODE=local/.test(envLocal),
    "AUTH_MODE=local in .env.local"
  );
  check(
    "no_database_url",
    !/^DATABASE_URL=/m.test(envLocal),
    "no hosted Postgres"
  );

  result.unlock = await unlockD3serv();
  check(
    "unlock",
    result.unlock?.skipped || result.unlock?.status === 200,
    JSON.stringify(result.unlock)
  );

  const unauthCtx = await browser.newContext();
  const unauthPage = await unauthCtx.newPage();
  await unauthPage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  const loginHtml = await unauthPage.content();
  result.loginHasQaCreds =
    /Password1/i.test(loginHtml) || /123456/.test(loginHtml);
  check("login_no_qa_creds", !result.loginHasQaCreds, "login HTML");
  await unauthCtx.close();

  await loginAdmin(page);
  check("login_skips_mfa", result.loginSkippedMfa, result.loginLanded);

  const routes = [
    "/",
    `/projects/${DEMO_PROJECT}/tasks`,
    `/projects/${DEMO_PROJECT}/schedule`,
    `/projects/${DEMO_PROJECT}/budget`,
    "/procurement",
    "/procurement/orders",
    "/procurement/requests",
    "/settings/security",
  ];
  for (const route of routes) {
    const res = await page.goto(`${BASE}${route}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    const entry = {
      route,
      status: res?.status() ?? 0,
      url: page.url(),
      title: await page
        .locator("h1, h2")
        .first()
        .textContent()
        .catch(() => null),
    };
    result.routes.push(entry);
    check(
      `route_${route}`,
      entry.status === 200 && !entry.url.includes("/login"),
      `${entry.status} ${entry.url} ${entry.title}`
    );
  }

  await page.goto(`${BASE}/settings/security`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const securityEval = await page.evaluate(() => {
    const sw = document.querySelector("[role='switch'], button[aria-checked]");
    return {
      hasSwitch: Boolean(sw),
      checked:
        sw?.getAttribute("aria-checked") ??
        sw?.getAttribute("data-state") ??
        null,
    };
  });
  check(
    "mfa_switch_off",
    securityEval.hasSwitch &&
      (securityEval.checked === "false" ||
        securityEval.checked === "unchecked" ||
        securityEval.checked === "off"),
    JSON.stringify(securityEval)
  );

  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector("h1, h2", { timeout: 15000 });
  await page.screenshot({ path: OUT, fullPage: false });
  check("screenshot", fs.existsSync(OUT), OUT);

  result.ok = result.checks.every((c) => c.ok);
} catch (e) {
  result.error = String(e?.message ?? e);
  result.ok = false;
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
