/**
 * QA: per-item start/finish (calendar days) persist; no Phase saved button;
 * Mark phase complete remains. Login: d3serv@outlook.com / Password1.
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
const PKG = `QA phase dates ${stamp}`;
const STORE_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-phase-dates"
);
const OUT_DIR = process.env.PHASE_DATES_SHOT_DIR ?? STORE_DIR;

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
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

async function stepDates(page, key) {
  const row = page.getByTestId(`step-row-${key}`);
  return {
    status: await row.getAttribute("data-status"),
    start: await row.getAttribute("data-start"),
    end: await row.getAttribute("data-end"),
    startInput: await page.getByTestId(`step-start-${key}`).inputValue(),
    endInput: await page.getByTestId(`step-end-${key}`).inputValue(),
    calendarLabel: (
      await page.getByTestId(`step-calendar-days-${key}`).innerText()
    ).trim(),
  };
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
  chrome: {},
  afterSave: {},
  afterReload: {},
  shots: {},
  errors: [],
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.unlock = await unlockD3serv();
  await loginAdmin(page);

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("procurement-kpis").waitFor({ timeout: 20000 });

  if (!(await page.getByTestId("create-package-form").count())) {
    await page.getByTestId("new-package").first().click();
    await page.getByTestId("create-package-form").waitFor({ timeout: 8000 });
  }
  const titleInput = page.locator('input[name="title"]');
  await titleInput.waitFor({ timeout: 15000 });
  await titleInput.fill(PKG);
  const createBtn = page.getByRole("button", { name: /^Create package$/i });
  await expectEnabled(createBtn);
  await createBtn.click({ force: true });
  const pkgButton = page.getByRole("button", { name: PKG });
  let selectedTitle = PKG;
  try {
    await pkgButton.waitFor({ timeout: 25000 });
    await pkgButton.click();
  } catch (createErr) {
    result.errors.push(`create-wait: ${createErr}`);
    const fallback = page
      .locator("aside")
      .getByRole("button")
      .filter({ hasText: /QA phase /i })
      .first();
    await fallback.waitFor({ timeout: 10000 });
    selectedTitle = (await fallback.innerText()).split("\n")[0].trim();
    await fallback.click();
    result.pkg = selectedTitle;
  }
  await page.getByRole("heading", { name: selectedTitle }).waitFor({
    timeout: 15000,
  });
  await selectPackageView(page, "advanced");

  const phaseB = page.getByTestId("phase-panel-B");
  await phaseB.scrollIntoViewIfNeeded();
  result.chrome = {
    savePhaseCount: await page.getByTestId("save-phase-B").count(),
    completePhaseLabel: (
      await page.getByTestId("complete-phase-B").innerText()
    ).trim(),
    startVisible: await page.getByTestId("step-start-b_draft").isVisible(),
    endVisible: await page.getByTestId("step-end-b_draft").isVisible(),
  };
  if (result.chrome.savePhaseCount !== 0) {
    throw new Error("Phase saved / Save phase button is still present");
  }
  if (!/Mark phase complete/i.test(result.chrome.completePhaseLabel)) {
    throw new Error(
      `expected Mark phase complete, got ${result.chrome.completePhaseLabel}`
    );
  }

  const editorShot = path.join(OUT_DIR, "date-editor.png");
  await page.screenshot({ path: editorShot, fullPage: false });
  result.shots.editor = editorShot;

  await page.getByTestId("step-start-b_draft").fill("2026-03-02");
  await page.getByTestId("step-end-b_draft").fill("2026-03-09");
  await page.waitForFunction(() => {
    const el = document.querySelector(
      '[data-testid="step-calendar-days-b_draft"]'
    );
    return el?.textContent?.includes("8 calendar days");
  });
  await page.getByTestId("save-step-b_draft").click();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-testid="step-row-b_draft"]');
    return (
      row?.getAttribute("data-start") === "2026-03-02" &&
      row?.getAttribute("data-end") === "2026-03-09"
    );
  }, null, { timeout: 15000 });
  await page.waitForTimeout(1800);
  result.afterSave = await stepDates(page, "b_draft");
  if (
    result.afterSave.start !== "2026-03-02" ||
    result.afterSave.end !== "2026-03-09" ||
    result.afterSave.calendarLabel !== "8 calendar days"
  ) {
    throw new Error(`dates did not stick: ${JSON.stringify(result.afterSave)}`);
  }

  const savedShot = path.join(OUT_DIR, "after-save.png");
  await phaseB.scrollIntoViewIfNeeded();
  await page.screenshot({ path: savedShot, fullPage: false });
  result.shots.save = savedShot;

  await page.reload({ waitUntil: "networkidle", timeout: 45000 });
  await page.getByRole("button", { name: result.pkg }).click();
  await page.getByRole("heading", { name: result.pkg }).waitFor({ timeout: 15000 });
  await selectPackageView(page, "advanced");
  result.afterReload = await stepDates(page, "b_draft");
  if (
    result.afterReload.start !== "2026-03-02" ||
    result.afterReload.end !== "2026-03-09" ||
    result.afterReload.startInput !== "2026-03-02" ||
    result.afterReload.endInput !== "2026-03-09" ||
    result.afterReload.calendarLabel !== "8 calendar days"
  ) {
    throw new Error(
      `reload lost dates: ${JSON.stringify(result.afterReload)}`
    );
  }
  result.chromeAfterReload = {
    savePhaseCount: await page.getByTestId("save-phase-B").count(),
    completePhase: await page.getByTestId("complete-phase-B").innerText(),
  };
  if (result.chromeAfterReload.savePhaseCount !== 0) {
    throw new Error("Phase saved button returned after reload");
  }

  const reloadShot = path.join(OUT_DIR, "after-reload.png");
  await page.locator('[data-testid="phase-panel-B"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: reloadShot, fullPage: false });
  result.shots.reload = reloadShot;

  result.ok =
    result.chrome.savePhaseCount === 0 &&
    result.afterSave.start === "2026-03-02" &&
    result.afterReload.end === "2026-03-09";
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
