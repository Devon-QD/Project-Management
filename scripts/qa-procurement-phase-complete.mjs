/**
 * QA: Mark phase complete sets every step in that phase to Done, saves,
 * green highlight. Per-item Done still works.
 * Login: d3serv@outlook.com / Password1 (MFA off, or 123456 if prompted).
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
const PKG = `QA phase complete ${stamp}`;
const STORE_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media"
);
const SHOT =
  process.env.PHASE_COMPLETE_SHOT ??
  path.join(STORE_DIR, "procurement-phase-complete.png");
const JSON_OUT =
  process.env.PHASE_COMPLETE_JSON ??
  path.join(STORE_DIR, "procurement-phase-complete.json");

async function unlockD3serv() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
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

async function stepState(page, key) {
  const row = page.getByTestId(`step-row-${key}`);
  return {
    status: await row.getAttribute("data-status"),
    justSaved: (await row.getAttribute("data-just-saved")) === "true",
    doneClass: await row.evaluate((el) =>
      el.classList.contains("procurement-step-done")
    ),
    savedClass: await row.evaluate((el) =>
      el.classList.contains("procurement-step-saved")
    ),
    select: await page
      .getByTestId(`step-form-${key}`)
      .locator('select[name="status"]')
      .inputValue(),
    badge: await page.getByTestId(`step-done-badge-${key}`).count(),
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
  shot: SHOT,
  url: `${BASE}/projects/${DEMO_PROJECT}/procurement`,
  unlock: null,
  itemSave: {},
  afterWait: {},
  phaseComplete: {},
  afterReload: {},
  otherPhase: {},
  errors: [],
};

try {
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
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

  page.on("pageerror", (err) => result.errors.push(`pageerror: ${err}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") result.errors.push(`console: ${msg.text()}`);
  });

  const titleInput = page.locator('input[name="title"]');
  await titleInput.waitFor({ timeout: 15000 });
  await titleInput.fill(PKG);
  const createBtn = page.getByRole("button", { name: /^Create package$/i });
  await createBtn.waitFor({ state: "visible", timeout: 10000 });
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
      .filter({ hasText: /QA phase save/i })
      .first();
    await fallback.waitFor({ timeout: 10000 });
    selectedTitle = (await fallback.innerText()).split("\n")[0].trim();
    await fallback.click();
    result.pkg = selectedTitle;
  }
  await page.getByRole("heading", { name: selectedTitle }).waitFor({
    timeout: 15000,
  });

  const itemKey = "d_opening";
  const itemSelect = page
    .getByTestId(`step-form-${itemKey}`)
    .locator('select[name="status"]');
  await page.locator('[data-testid="phase-panel-D"]').scrollIntoViewIfNeeded();
  await itemSelect.selectOption("done");
  await page.getByTestId(`save-step-${itemKey}`).click({ force: true });
  await page.waitForFunction(
    (key) => {
      const row = document.querySelector(`[data-testid="step-row-${key}"]`);
      return row?.getAttribute("data-status") === "done";
    },
    itemKey,
    { timeout: 15000 }
  );
  result.itemSave = await stepState(page, itemKey);
  await page.waitForTimeout(1800);
  result.afterWait = await stepState(page, itemKey);
  if (result.afterWait.status !== "done" || result.afterWait.select !== "done") {
    throw new Error(
      `per-item Done snapped back: ${JSON.stringify(result.afterWait)}`
    );
  }

  await page.locator('[data-testid="phase-panel-C"]').scrollIntoViewIfNeeded();
  await page.getByTestId("complete-phase-C").click({ force: true });
  await page.waitForFunction(() => {
    const panel = document.querySelector('[data-testid="phase-panel-C"]');
    const issue = document.querySelector('[data-testid="step-row-c_issue"]');
    const tender = document.querySelector('[data-testid="step-row-c_tender"]');
    const addenda = document.querySelector('[data-testid="step-row-c_addenda"]');
    return (
      panel?.getAttribute("data-phase-complete") === "true" &&
      issue?.getAttribute("data-status") === "done" &&
      tender?.getAttribute("data-status") === "done" &&
      addenda?.getAttribute("data-status") === "done"
    );
  }, null, { timeout: 15000 });
  await page.waitForTimeout(600);

  const panel = page.getByTestId("phase-panel-C");
  result.phaseComplete = {
    panelComplete: (await panel.getAttribute("data-phase-complete")) === "true",
    panelDoneClass: await panel.evaluate((el) =>
      el.classList.contains("procurement-phase-complete")
    ),
    button: await page.getByTestId("complete-phase-C").innerText(),
    badge: await page.getByTestId("phase-complete-badge-C").count(),
    issue: await stepState(page, "c_issue"),
    tender: await stepState(page, "c_tender"),
    addenda: await stepState(page, "c_addenda"),
    otherPhaseItem: await stepState(page, itemKey),
    otherPhaseStage1: await stepState(page, "d_stage1"),
  };
  if (
    !result.phaseComplete.panelComplete ||
    !result.phaseComplete.panelDoneClass ||
    result.phaseComplete.issue.status !== "done" ||
    result.phaseComplete.tender.status !== "done" ||
    result.phaseComplete.addenda.status !== "done" ||
    !result.phaseComplete.issue.doneClass ||
    result.phaseComplete.otherPhaseItem.status !== "done" ||
    result.phaseComplete.otherPhaseStage1.status !== "not_started"
  ) {
    throw new Error(
      `phase complete did not stick: ${JSON.stringify(result.phaseComplete)}`
    );
  }

  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOT, fullPage: false });
  result.shot = SHOT;

  await page.reload({ waitUntil: "networkidle", timeout: 45000 });
  await page.getByRole("button", { name: result.pkg }).click();
  await page.getByRole("heading", { name: result.pkg }).waitFor({ timeout: 15000 });
  result.afterReload = {
    panelComplete:
      (await page
        .getByTestId("phase-panel-C")
        .getAttribute("data-phase-complete")) === "true",
    issue: await stepState(page, "c_issue"),
    tender: await stepState(page, "c_tender"),
    addenda: await stepState(page, "c_addenda"),
    itemDone: await stepState(page, itemKey),
    other: await stepState(page, "d_stage1"),
  };
  if (
    !result.afterReload.panelComplete ||
    result.afterReload.issue.status !== "done" ||
    result.afterReload.tender.status !== "done" ||
    result.afterReload.addenda.status !== "done" ||
    result.afterReload.itemDone.status !== "done" ||
    result.afterReload.other.status !== "not_started"
  ) {
    throw new Error(
      `reload lost phase complete: ${JSON.stringify(result.afterReload)}`
    );
  }
  result.otherPhase = result.afterReload.other;

  result.ok =
    result.afterWait.status === "done" &&
    result.afterWait.doneClass === true &&
    result.phaseComplete.issue.doneClass === true &&
    result.afterReload.issue.status === "done" &&
    result.afterReload.itemDone.status === "done";
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  const failShot = path.join(path.dirname(SHOT), "procurement-phase-complete-failure.png");
  await page.screenshot({ path: failShot, fullPage: true }).catch(() => {});
  result.failShot = failShot;
} finally {
  await browser.close();
}

fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
