/** Crawl local-adapted production fixes and capture local-prod-fixes.png. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.LOCAL_PROD_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/local-prod-fixes.png"
  );

const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const result = {
  ok: false,
  out: OUT,
  routes: [],
  loginHasQaCreds: null,
  checks: [],
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  const ctx = await browser.newContext();
  const loginPage = await ctx.newPage();
  await loginPage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  const loginHtml = await loginPage.content();
  result.loginHasQaCreds =
    /Password1/i.test(loginHtml) || /123456/.test(loginHtml);
  result.checks.push({
    name: "login_no_qa_creds",
    ok: !result.loginHasQaCreds,
  });
  await ctx.close();

  await loginAdmin(page);

  const routes = [
    `/projects/${DEMO_PROJECT}/taking-over`,
    `/projects/${DEMO_PROJECT}/disputes`,
    "/procurement",
    "/portal/client",
    "/settings",
  ];
  for (const route of routes) {
    const res = await page.goto(`${BASE}${route}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    result.routes.push({
      route,
      status: res?.status() ?? 0,
      url: page.url(),
    });
  }

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/taking-over`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.waitForSelector("h2", { timeout: 15000 });
  await page.screenshot({ path: OUT, fullPage: false });
  result.ok = result.checks.every((c) => c.ok) && result.routes.every((r) => r.status === 200);
} catch (e) {
  result.error = String(e?.message ?? e);
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
