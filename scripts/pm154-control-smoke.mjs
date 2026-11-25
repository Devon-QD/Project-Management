/**
 * PM-154 QA: Field control — RFIs, COs, punch on demo project.
 * Runs against live next start (default http://127.0.0.1:3000). No rebuild.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const DEMO_PROJECT_ID = "00000000-0000-4000-8000-000000000501";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())));
});
const page = await context.newPage();

const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));

const result = {
  ok: false,
  stamp: null,
  controlLoaded: false,
  seedRfi: false,
  seedCo: false,
  seedPunch: false,
  createRfi: false,
  answerRfi: false,
  createCo: false,
  approveCo: false,
  createPunch: false,
  advancePunch: false,
  tabs: {},
  pageErrors: [],
  errors: [],
};

async function login() {
  // PM has RFI/CO/punch perms and no MFA in local mode
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    if (!("caches" in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  });
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => !u.pathname.startsWith("/login") || u.pathname.includes("/mfa"),
    { timeout: 20000 }
  );
  if (page.url().includes("/mfa")) {
    await page.getByLabel("Authenticator code").fill("123456");
    await page.getByRole("button", { name: /^Verify$/i }).click();
    await page.waitForURL(
      (u) => !u.pathname.startsWith("/login") && !u.pathname.includes("/mfa"),
      { timeout: 20000 }
    );
  }
}

try {
  const probe = await page.goto(`${BASE}/login`, {
    waitUntil: "domcontentloaded",
  });
  result.stamp = probe?.headers()?.["x-pm-tu-build"] ?? null;

  await login();

  const controlUrl = `${BASE}/projects/${DEMO_PROJECT_ID}/control`;
  await page.goto(controlUrl, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: /Field control/i }).waitFor({
    timeout: 15000,
  });
  result.controlLoaded = true;

  // Default tab: rfis
  result.seedRfi =
    (await page.getByText(/RFI-\d+ · Pile length clarification/i).count()) > 0;

  const rfiSubject = `QA RFI ${stamp}`;
  await page.getByPlaceholder("Subject").fill(rfiSubject);
  await page.getByPlaceholder("Question").fill(`Does QA loop ${stamp} work?`);
  await page.getByRole("button", { name: /^Create RFI$/i }).click();
  await page.getByText(new RegExp(`${rfiSubject} · open`, "i")).waitFor({
    timeout: 10000,
  });
  result.createRfi = true;

  const rfiRow = page.locator("li", { hasText: rfiSubject });
  await rfiRow.getByPlaceholder("Answer").fill(`Answered ${stamp}`);
  await rfiRow.getByRole("button", { name: /^Answer$/i }).click();
  await rfiRow
    .getByText(new RegExp(`Answer: Answered ${stamp}`, "i"))
    .waitFor({ timeout: 10000 });
  result.answerRfi =
    (await rfiRow.getByText(/answered/i).count()) > 0 ||
    (await rfiRow.innerText()).toLowerCase().includes("answered");

  // Changes tab
  await page.getByRole("button", { name: /^changes$/i }).click();
  await page.getByRole("heading", { name: /^Change orders$/i }).waitFor({
    timeout: 5000,
  });
  result.tabs.changes = true;
  result.seedCo =
    (await page.getByText(/CO-\d+ · Extra pile embedment/i).count()) > 0;

  const coTitle = `QA CO ${stamp}`;
  await page.getByPlaceholder("Title").fill(coTitle);
  await page.getByPlaceholder("TT$").fill("12500");
  await page.getByPlaceholder("Days").fill("2");
  await page.getByRole("button", { name: /^Create CO$/i }).click();
  await page.getByText(new RegExp(`${coTitle}.*pending`, "i")).waitFor({
    timeout: 10000,
  });
  result.createCo = true;

  const coRow = page.locator("li", { hasText: coTitle });
  await coRow.getByRole("button", { name: /Approve → budget/i }).click();
  await page
    .getByText(new RegExp(`${coTitle}.*executed`, "i"))
    .waitFor({ timeout: 10000 });
  result.approveCo = true;

  // Punch tab
  await page.getByRole("button", { name: /^punch$/i }).click();
  await page.getByRole("heading", { name: /^Punch list$/i }).waitFor({
    timeout: 5000,
  });
  result.tabs.punch = true;
  result.seedPunch =
    (await page.getByText(/Touch-up paint on rail/i).count()) > 0;

  const punchTitle = `QA Punch ${stamp}`;
  await page.getByPlaceholder("Item").fill(punchTitle);
  await page.getByPlaceholder("Location").fill(`Bay ${stamp}`);
  await page.getByRole("button", { name: /^Add$/i }).click();
  await page
    .getByText(new RegExp(`${punchTitle} · Bay ${stamp} · open`, "i"))
    .waitFor({ timeout: 10000 });
  result.createPunch = true;

  const punchRow = page.locator("li", { hasText: punchTitle });
  await punchRow.getByRole("button", { name: /^Advance$/i }).click();
  await page
    .getByText(new RegExp(`${punchTitle}.*in_progress`, "i"))
    .waitFor({ timeout: 10000 });
  await punchRow.getByRole("button", { name: /^Advance$/i }).click();
  await page
    .getByText(new RegExp(`${punchTitle}.*ready_for_inspection`, "i"))
    .waitFor({ timeout: 10000 });
  await punchRow.getByRole("button", { name: /^Advance$/i }).click();
  await page
    .getByText(new RegExp(`${punchTitle}.*closed`, "i"))
    .waitFor({ timeout: 10000 });
  result.advancePunch = true;

  // Spot-check remaining tabs load without crash
  for (const tab of [
    "submittals",
    "inspections",
    "meetings",
    "automations",
    "markups",
    "trash",
  ]) {
    await page.getByRole("button", { name: new RegExp(`^${tab}$`, "i") }).click();
    await page.waitForTimeout(400);
    result.tabs[tab] = pageErrors.length === 0;
  }

  result.pageErrors = [...pageErrors];
  result.ok =
    result.controlLoaded &&
    result.createRfi &&
    result.answerRfi &&
    result.createCo &&
    result.approveCo &&
    result.createPunch &&
    result.advancePunch &&
    pageErrors.length === 0;
} catch (e) {
  result.errors.push(String(e?.message || e));
  result.pageErrors = [...pageErrors];
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
