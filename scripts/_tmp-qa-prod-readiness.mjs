/** Read-only production-readiness walk of live :3000. Do not restart. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/production-readiness.png");
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const DATA_DIR = path.join(ROOT, ".data");

const result = {
  ok: false,
  out: OUT,
  health: null,
  unlock: null,
  sidecar: null,
  java: null,
  jarExists: null,
  authModeFile: null,
  loginHasQaCreds: null,
  loginSkippedMfa: null,
  loginLanded: null,
  unauth: [],
  routes: [],
  settings: {},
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

  const envLocal = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
  result.authModeFile = /AUTH_MODE=local/.test(envLocal);
  check("auth_mode_local_file", result.authModeFile, "AUTH_MODE=local in .env.local");

  const java = spawnSync("/opt/homebrew/opt/openjdk/bin/java", ["-version"], {
    encoding: "utf8",
    timeout: 8000,
  });
  result.java = `${java.stderr || java.stdout || ""}`.trim().split("\n")[0];
  result.jarExists = fs.existsSync(path.join(ROOT, "vendor/mpxj-convert.jar"));
  result.sidecar = {
    javaOk: java.status === 0,
    jarOk: result.jarExists,
    ready: java.status === 0 && result.jarExists,
    javaDetail: result.java,
  };
  check("mpp_sidecar_ready", result.sidecar.ready, JSON.stringify(result.sidecar));

  result.unlock = await unlockD3serv();
  check(
    "unlock",
    result.unlock?.skipped || result.unlock?.status === 200,
    JSON.stringify(result.unlock)
  );

  const unauthCtx = await browser.newContext();
  const unauthPage = await unauthCtx.newPage();
  for (const route of ["/", "/projects", "/portal/client", "/settings"]) {
    const res = await unauthPage.goto(`${BASE}${route}`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    const entry = {
      route,
      status: res?.status() ?? 0,
      url: unauthPage.url(),
    };
    result.unauth.push(entry);
    check(
      `unauth_${route}`,
      /\/login/.test(entry.url),
      `${entry.status} ${entry.url}`
    );
  }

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
    `/projects/${DEMO_PROJECT}/taking-over`,
    `/projects/${DEMO_PROJECT}/disputes`,
    `/projects/${DEMO_PROJECT}/schedule`,
    "/procurement",
    "/portal/client",
    "/settings",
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
      title: await page.locator("h1, h2").first().textContent().catch(() => null),
      version: await page.locator("text=/v1\\.0\\.\\d+/").first().textContent().catch(() => null),
    };
    result.routes.push(entry);
    check(`route_${route}`, entry.status === 200, `${entry.status} ${entry.url}`);
  }

  await page.goto(`${BASE}/settings`, { waitUntil: "networkidle", timeout: 45000 });
  const settingsEval = await page.evaluate(() => {
    const body = document.body.innerText;
    return {
      emailStub: /Stub/i.test(body),
      securityTile: Boolean(document.querySelector("a[href='/settings/security']")),
      version: document.body.innerText.match(/v1\.0\.\d+/)?.[0] ?? null,
    };
  });
  result.settings.hub = settingsEval;
  check("email_stub", settingsEval.emailStub, JSON.stringify(settingsEval));
  check("security_tile", settingsEval.securityTile, JSON.stringify(settingsEval));

  await page.goto(`${BASE}/settings/security`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const securityEval = await page.evaluate(() => {
    const body = document.body.innerText;
    const sw = document.querySelector("[role='switch'], button[aria-checked]");
    return {
      text: body.slice(0, 800),
      hasSwitch: Boolean(sw),
      checked: sw?.getAttribute("aria-checked") ?? sw?.getAttribute("data-state") ?? null,
    };
  });
  result.settings.security = securityEval;
  check(
    "mfa_switch_off",
    securityEval.hasSwitch &&
      (securityEval.checked === "false" || securityEval.checked === "unchecked" || securityEval.checked === "off"),
    JSON.stringify(securityEval)
  );

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/schedule`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const scheduleEval = await page.evaluate(() => {
    const body = document.body.innerText;
    return {
      mentionsMpp: /\.mpp/i.test(body),
      mentionsSidecar: /sidecar|MPXJ|native/i.test(body),
      snippet: body.slice(0, 600),
    };
  });
  result.settings.schedule = scheduleEval;
  check("schedule_mentions_mpp", scheduleEval.mentionsMpp, JSON.stringify(scheduleEval));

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
process.exit(result.ok ? 0 : 1);
