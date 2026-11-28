/**
 * QA: package create uses one start date + chained calendar-day durations;
 * Advanced toggle for custom per-step dates; after create, Basic = status/
 * complete and Advanced = date fields. No sample seed. Login:
 * d3serv@outlook.com / Password1 (MFA off).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const PKG = `QA pkg views ${stamp}`;
const STORE_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-package-views"
);
const OUT_DIR = process.env.PKG_VIEWS_SHOT_DIR ?? STORE_DIR;

async function unlockD3serv() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function selectPackageView(page, mode) {
  const item = page.getByTestId(`package-view-${mode}`);
  if (!(await item.isVisible().catch(() => false))) {
    await page.getByTestId("package-card-menu").click();
    await item.waitFor({ state: "visible", timeout: 5000 });
  }
  await item.click({ force: true });
}

async function expectEnabled(locator) {
  await locator.waitFor({ state: "visible", timeout: 10000 });
  await locator.evaluate((el) => {
    if (el instanceof HTMLButtonElement && el.disabled) {
      throw new Error("button is disabled");
    }
  });
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) =>
      u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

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

const result = {
  ok: false,
  pkg: PKG,
  outDir: OUT_DIR,
  url: `${BASE}/projects/${DEMO_PROJECT}/procurement`,
  unlock: null,
  health: null,
  create: {},
  basic: {},
  advanced: {},
  shots: {},
  errors: [],
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.unlock = await unlockD3serv();
  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json().catch(() => null);

  await loginAdmin(page);
  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("procurement-kpis").waitFor({ timeout: 20000 });

  const form = page.getByTestId("create-package-form");
  if (!(await form.count())) {
    await page.getByTestId("new-package").first().click();
  }
  await form.waitFor({ timeout: 15000 });
  result.create.startVisible = await page
    .getByTestId("package-start-date")
    .isVisible();
  result.create.advancedOff = (await form.getAttribute("data-advanced")) === "false";
  result.create.advancedDatesCount = await page
    .getByTestId("create-advanced-dates")
    .count();
  const createBasicShot = path.join(OUT_DIR, "create-basic.png");
  await form.scrollIntoViewIfNeeded();
  await page.screenshot({ path: createBasicShot, fullPage: false });
  result.shots.createBasic = createBasicShot;

  await page.getByTestId("create-advanced-toggle").check();
  await page.getByTestId("create-advanced-dates").waitFor({ timeout: 5000 });
  result.create.advancedOn = (await form.getAttribute("data-advanced")) === "true";
  result.create.createStepStartVisible = await page
    .getByTestId("create-step-start-a_prf")
    .isVisible();
  const createAdvancedShot = path.join(OUT_DIR, "create-advanced.png");
  await page.getByTestId("create-advanced-dates").scrollIntoViewIfNeeded();
  await page.screenshot({ path: createAdvancedShot, fullPage: false });
  result.shots.createAdvanced = createAdvancedShot;

  await page.getByTestId("create-advanced-toggle").uncheck();
  await page
    .getByTestId("create-advanced-dates")
    .waitFor({ state: "hidden", timeout: 8000 })
    .catch(() => {});
  const titleInput = page
    .getByTestId("create-package-form")
    .locator('input[name="title"]');
  await titleInput.fill(PKG);
  const startInput = page.getByTestId("package-start-date");
  await startInput.fill("2026-03-06");
  await startInput.blur();
  const createBtn = page.getByRole("button", { name: /^Create package$/i });
  await expectEnabled(createBtn);
  await createBtn.scrollIntoViewIfNeeded();
  await createBtn.click();

  const pkgButton = page.getByRole("button", { name: PKG });
  try {
    await pkgButton.waitFor({ timeout: 45000 });
  } catch (createErr) {
    await page.reload({ waitUntil: "networkidle", timeout: 45000 });
    try {
      await pkgButton.waitFor({ timeout: 15000 });
    } catch {
      const alert = page.getByRole("alert");
      const alertText = (await alert.first().textContent().catch(() => "")) ?? "";
      throw new Error(
        `create-wait: ${createErr}; alert=${alertText.trim()}; url=${page.url()}`
      );
    }
  }
  await pkgButton.click();
  await page.getByRole("heading", { name: PKG }).waitFor({ timeout: 15000 });

  const tracker = page.getByTestId("package-tracker");
  await tracker.waitFor({ timeout: 10000 });
  result.basic.view = await tracker.getAttribute("data-view");
  result.basic.completePhase = (
    await page.getByTestId("complete-phase-A").innerText()
  ).trim();
  result.basic.statusSelects = await page
    .locator('[data-testid^="step-form-"] select[name="status"]')
    .count();
  result.basic.dateInputs = await page
    .locator('[data-testid^="step-start-"]')
    .count();
  result.basic.prfStart = await page
    .getByTestId("step-row-a_prf")
    .getAttribute("data-start");
  result.basic.prfEnd = await page
    .getByTestId("step-row-a_prf")
    .getAttribute("data-end");
  if (result.basic.view !== "basic") {
    throw new Error(`expected Basic after create, got ${result.basic.view}`);
  }
  if (result.basic.dateInputs !== 0) {
    throw new Error(`Basic still shows date fields: ${result.basic.dateInputs}`);
  }
  if (!/Mark phase complete/i.test(result.basic.completePhase)) {
    throw new Error(`expected Mark phase complete, got ${result.basic.completePhase}`);
  }
  if (result.basic.prfStart !== "2026-03-06" || result.basic.prfEnd !== "2026-03-08") {
    throw new Error(
      `chain dates wrong: ${result.basic.prfStart} → ${result.basic.prfEnd}`
    );
  }

  await page.getByTestId("phase-panel-A").scrollIntoViewIfNeeded();
  const basicShot = path.join(OUT_DIR, "view-basic.png");
  await page.screenshot({ path: basicShot, fullPage: false });
  result.shots.viewBasic = basicShot;

  await selectPackageView(page, "advanced");
  await page.getByTestId("step-start-a_prf").waitFor({ timeout: 8000 });
  result.advanced.view = await tracker.getAttribute("data-view");
  result.advanced.dateInputs = await page
    .locator('[data-testid^="step-start-"]')
    .count();
  result.advanced.prfStartInput = await page
    .getByTestId("step-start-a_prf")
    .inputValue();
  result.advanced.prfEndInput = await page
    .getByTestId("step-end-a_prf")
    .inputValue();
  result.advanced.prfDays = (
    await page.getByTestId("step-calendar-days-a_prf").innerText()
  ).trim();
  result.advanced.completePhase = (
    await page.getByTestId("complete-phase-A").innerText()
  ).trim();
  if (result.advanced.view !== "advanced") {
    throw new Error(`expected Advanced, got ${result.advanced.view}`);
  }
  if (result.advanced.dateInputs < 5) {
    throw new Error(`Advanced missing date fields: ${result.advanced.dateInputs}`);
  }
  if (
    result.advanced.prfStartInput !== "2026-03-06" ||
    result.advanced.prfEndInput !== "2026-03-08" ||
    result.advanced.prfDays !== "3 calendar days"
  ) {
    throw new Error(`advanced dates: ${JSON.stringify(result.advanced)}`);
  }

  await page.getByTestId("phase-panel-A").scrollIntoViewIfNeeded();
  const advancedShot = path.join(OUT_DIR, "view-advanced.png");
  await page.screenshot({ path: advancedShot, fullPage: false });
  result.shots.viewAdvanced = advancedShot;

  result.ok =
    result.create.startVisible &&
    result.create.advancedOff &&
    result.create.advancedDatesCount === 0 &&
    result.basic.dateInputs === 0 &&
    result.advanced.dateInputs >= 5 &&
    result.basic.prfStart === "2026-03-06";
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  const failShot = path.join(OUT_DIR, "failure.png");
  await page.screenshot({ path: failShot, fullPage: true }).catch(() => {});
  result.shots.failure = failShot;
} finally {
  await browser.close();
}

const jsonPath = path.join(OUT_DIR, "qa.json");
fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
