/**
 * PM-152 QA: org + project procurement A–H hub.
 * Run against a live next start (default http://127.0.0.1:3001).
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3001";
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";

const out = {
  when: new Date().toISOString(),
  base: BASE,
  buildId: null,
  ok: false,
  checks: {},
  errors: [],
};

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  if (!page.url().includes("/login/mfa")) {
    await page.getByLabel("Email").fill("d3serv@outlook.com");
    await page.getByLabel("Password").fill("Password1");
    await page.getByRole("button", { name: /sign in|log in/i }).click();
  }
  await page.waitForURL(
    (u) => u.pathname === "/login/mfa" || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code/i).fill("123456");
    await page.getByRole("button", { name: /^Verify$/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 20000,
    });
  }
}

async function broke(page) {
  return page
    .getByText(/Something broke|Application error/i)
    .first()
    .isVisible()
    .catch(() => false);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())));
});
const page = context.newPage ? await context.newPage() : await context.newPage();
page.on("pageerror", (e) =>
  out.errors.push(`pageerror: ${String(e).slice(0, 300)}`)
);

try {
  const probe = await page.goto(`${BASE}/login`, {
    waitUntil: "domcontentloaded",
  });
  out.buildId = probe?.headers()?.["x-pm-tu-build"] ?? null;

  await loginAdmin(page);

  // --- Org rollup ---
  const org = { ok: false, details: {} };
  await page.goto(`${BASE}/procurement`, { waitUntil: "networkidle" });
  org.details.url = page.url();
  org.details.broke = await broke(page);
  org.details.title = await page
    .locator("h1, [data-slot=page-header]")
    .first()
    .innerText()
    .catch(() => null);
  const body = await page.locator("body").innerText();
  org.details.hasProjectHubs = /Project hubs/i.test(body);
  org.details.hasJettyOrPackage = /Jetty|package/i.test(body);
  org.details.hasOrgTools = /Organisation tools|Purchase requests|Suppliers/i.test(
    body
  );
  org.details.hasAHHint = /A–H|A-H|phase tracker/i.test(body);
  // Deep link to demo project hub
  const hubLink = page.locator(`a[href*="/projects/${DEMO_PROJECT}/procurement"]`);
  org.details.demoHubLink = (await hubLink.count()) > 0;
  org.ok =
    !org.details.broke &&
    org.details.hasProjectHubs &&
    org.details.hasOrgTools &&
    (org.details.hasJettyOrPackage || org.details.demoHubLink);
  out.checks.orgRollup = org;

  // --- Project A–H hub ---
  const hub = { ok: false, details: {} };
  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/procurement`, {
    waitUntil: "networkidle",
  });
  hub.details.url = page.url();
  hub.details.broke = await broke(page);
  const hubBody = await page.locator("body").innerText();
  hub.details.hasJetty = /Jetty structural steel package/i.test(hubBody);
  hub.details.hasPhases = ["A", "B", "C", "D", "E", "F", "G", "H"].every((p) =>
    new RegExp(`Phase ${p}|\\b${p}\\b`).test(hubBody)
  );
  hub.details.hasPhaseAName = /Planning\s*&\s*Needs/i.test(hubBody);
  hub.details.hasPhaseHName = /Handover|delivery/i.test(hubBody);
  hub.details.hasCreate = /Create package|New package/i.test(hubBody);
  hub.details.hasStepStatuses = /Not started|In progress|Done/i.test(hubBody);
  hub.details.hasTorBoq = /ToR\s*\/\s*BoQ|ToR \/ BoQ/i.test(hubBody);
  // Update first step via its own form (avoid strict-mode on many Save buttons)
  let stepUpdate = { attempted: false, ok: false };
  const firstStepForm = page.locator("form").filter({
    has: page.locator('select[name="status"]'),
  }).first();
  if ((await firstStepForm.count()) > 0) {
    stepUpdate.attempted = true;
    await firstStepForm.locator('select[name="status"]').selectOption("done");
    await firstStepForm.getByRole("button", { name: /^Save$/i }).click();
    await page.waitForTimeout(1000);
    stepUpdate.broke = await broke(page);
    const after = await page.locator("body").innerText();
    stepUpdate.sawDone = /Done/i.test(after);
    stepUpdate.ok = !stepUpdate.broke;
  }
  hub.details.stepUpdate = stepUpdate;
  hub.ok =
    !hub.details.broke &&
    hub.details.hasJetty &&
    hub.details.hasPhaseAName &&
    hub.details.hasCreate &&
    hub.details.hasStepStatuses;
  out.checks.projectHub = hub;

  // --- Org tools deep routes (smoke HTTP via navigation) ---
  const tools = {};
  for (const path of [
    "/procurement/requests",
    "/procurement/orders",
    "/procurement/approvals",
    "/procurement/deliveries",
    "/procurement/suppliers",
    "/procurement/dashboard",
  ]) {
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    const b = await broke(page);
    tools[path] = { url: page.url(), broke: b, ok: !b && !page.url().includes("/login") };
  }
  out.checks.orgTools = tools;

  out.ok =
    org.ok &&
    hub.ok &&
    Object.values(tools).every((t) => t.ok) &&
    out.errors.length === 0;
} catch (e) {
  out.errors.push(String(e).slice(0, 500));
  out.ok = false;
} finally {
  await browser.close();
}

console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
