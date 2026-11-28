/**
 * QA: procurement phase Done sticks, whole-phase save, completed highlight.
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
const PKG = `QA phase save ${stamp}`;
const STORE_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-phase-save"
);
const OUT_DIR = process.env.PHASE_SAVE_SHOT_DIR ?? STORE_DIR;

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
  outDir: OUT_DIR,
  url: `${BASE}/projects/${DEMO_PROJECT}/procurement`,
  unlock: null,
  itemSave: {},
  afterWait: {},
  afterReload: {},
  phaseSave: {},
  afterPhaseReload: {},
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
  await page.locator('input[name="title"]').fill(PKG);
  await page.getByRole("button", { name: /^Create package$/i }).click();
  await page.getByRole("heading", { name: PKG }).waitFor({ timeout: 20000 });

  const phaseB = page.getByTestId("phase-toggle-B");
  if ((await page.getByTestId("phase-panel-B").getAttribute("data-open")) !== "true") {
    await phaseB.click();
  }

  const draftSelect = page
    .getByTestId("step-form-b_draft")
    .locator('select[name="status"]');
  await draftSelect.selectOption("done");
  await page.getByTestId("save-step-b_draft").click();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-testid="step-row-b_draft"]');
    return row?.getAttribute("data-status") === "done";
  }, null, { timeout: 15000 });

  result.itemSave = await stepState(page, "b_draft");
  await page.waitForTimeout(1800);
  result.afterWait = await stepState(page, "b_draft");
  if (result.afterWait.status !== "done" || result.afterWait.select !== "done") {
    throw new Error(
      `item save snapped back: ${JSON.stringify(result.afterWait)}`
    );
  }

  const itemShot = path.join(OUT_DIR, "after-item-save.png");
  await page.locator('[data-testid="phase-panel-B"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: itemShot, fullPage: false });
  result.shots.item = itemShot;

  await page.reload({ waitUntil: "networkidle", timeout: 45000 });
  await page.getByRole("button", { name: PKG }).click();
  await page.getByRole("heading", { name: PKG }).waitFor({ timeout: 15000 });
  result.afterReload = await stepState(page, "b_draft");
  if (result.afterReload.status !== "done" || result.afterReload.select !== "done") {
    throw new Error(
      `reload lost Done: ${JSON.stringify(result.afterReload)}`
    );
  }
  const reloadShot = path.join(OUT_DIR, "after-reload.png");
  await page.locator('[data-testid="phase-panel-B"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: reloadShot, fullPage: false });
  result.shots.reload = reloadShot;

  await page
    .getByTestId("step-form-b_legal_tech")
    .locator('select[name="status"]')
    .selectOption("done");
  await page
    .getByTestId("step-form-b_ao_issue")
    .locator('select[name="status"]')
    .selectOption("done");
  await page.getByTestId("save-phase-B").click();
  await page.waitForFunction(() => {
    const a = document.querySelector('[data-testid="step-row-b_legal_tech"]');
    const b = document.querySelector('[data-testid="step-row-b_ao_issue"]');
    return (
      a?.getAttribute("data-status") === "done" &&
      b?.getAttribute("data-status") === "done"
    );
  }, null, { timeout: 15000 });
  await page.waitForTimeout(800);
  result.phaseSave = {
    draft: await stepState(page, "b_draft"),
    legal: await stepState(page, "b_legal_tech"),
    ao: await stepState(page, "b_ao_issue"),
    savePhaseLabel: await page.getByTestId("save-phase-B").innerText(),
  };
  if (
    result.phaseSave.legal.status !== "done" ||
    result.phaseSave.ao.status !== "done"
  ) {
    throw new Error(`phase save did not stick: ${JSON.stringify(result.phaseSave)}`);
  }
  const phaseShot = path.join(OUT_DIR, "after-phase-save.png");
  await page.locator('[data-testid="phase-panel-B"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: phaseShot, fullPage: false });
  result.shots.phase = phaseShot;

  await page.reload({ waitUntil: "networkidle", timeout: 45000 });
  await page.getByRole("button", { name: PKG }).click();
  await page.getByRole("heading", { name: PKG }).waitFor({ timeout: 15000 });
  result.afterPhaseReload = {
    draft: await stepState(page, "b_draft"),
    legal: await stepState(page, "b_legal_tech"),
    ao: await stepState(page, "b_ao_issue"),
  };
  if (
    result.afterPhaseReload.draft.status !== "done" ||
    result.afterPhaseReload.legal.status !== "done" ||
    result.afterPhaseReload.ao.status !== "done"
  ) {
    throw new Error(
      `phase reload lost Done: ${JSON.stringify(result.afterPhaseReload)}`
    );
  }

  result.ok =
    result.afterWait.status === "done" &&
    result.afterReload.status === "done" &&
    result.afterWait.doneClass === true &&
    result.phaseSave.legal.doneClass === true &&
    result.afterPhaseReload.legal.status === "done";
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
