/**
 * Mark project complete on Settings. Screenshots to media/project-complete/.
 * No sample/QSL/CAP/CMU insert. Login: d3serv@outlook.com / Password1 (MFA off).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/project-complete");
const CHAG = "00000000-0000-4000-8000-000000000501";

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  try {
    await page.screenshot({ path: file, fullPage: true, timeout: 8000 });
  } catch {
    await page.screenshot({ path: file, fullPage: false, timeout: 8000 });
  }
  return file;
}

fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});

const result = {
  ok: false,
  version: null,
  shots: {},
  chag: {},
  created: null,
  after: {},
  errors: [],
};

try {
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.version = health.version ?? health?.ok;

  await login(page);

  async function deleteIfPresent(id) {
    await page.goto(`${BASE}/projects/${id}/settings`, {
      waitUntil: "domcontentloaded",
    });
    const del = page.getByTestId("delete-project");
    if (!(await del.count())) return false;
    await del.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ timeout: 8000 });
    await dialog.getByRole("button", { name: /delete project/i }).click();
    await page.waitForURL((u) => u.pathname === "/projects" || u.pathname === "/", {
      timeout: 15000,
    }).catch(() => null);
    return true;
  }
  await deleteIfPresent("260b7e33-3d66-4046-8068-71c263ba3c74");
  await deleteIfPresent("252ef083-390f-4d33-9460-9ecb80e88c18");
  await deleteIfPresent("157b57c6-08df-475e-ba60-a73a9502a89d");

  await page.goto(`${BASE}/projects/${CHAG}/settings`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("project-complete-zone").waitFor({ timeout: 15000 });
  await page.getByTestId("project-complete-zone").scrollIntoViewIfNeeded();
  result.shots.settings = await shot(page, "settings-complete.png");
  result.chag.button = await page.getByTestId("mark-project-complete").count();

  await page.getByTestId("mark-project-complete").click();
  await page.getByRole("dialog").waitFor({ timeout: 8000 });
  result.chag.generate = await page.getByTestId("generate-final-report").count();
  result.shots.confirm = await shot(page, "complete-confirm.png");
  await page.getByRole("button", { name: /^cancel$/i }).click();

  await page.goto(`${BASE}/projects/new`, { waitUntil: "domcontentloaded" });
  const wizard = page.locator("form").filter({ hasText: /step \d of 3/i });
  await wizard.waitFor({ timeout: 15000 });
  await wizard.locator('input[name="template_id"]').last().check();
  await wizard.getByRole("button", { name: /^continue$/i }).click();
  await wizard.getByLabel(/project name/i).waitFor({ state: "visible", timeout: 8000 });

  const code = `CPL-${Date.now().toString(36).slice(-6)}`;
  await wizard.getByLabel(/project name/i).fill("Completion check");
  await wizard.getByLabel(/^code/i).fill(code);
  await wizard.getByRole("button", { name: /^continue$/i }).click();
  await wizard.getByRole("button", { name: /^new project$/i }).click();
  await page.waitForURL((u) => /\/projects\/[0-9a-f-]{8,}/i.test(u.pathname), {
    timeout: 20000,
  });
  const createdId = page.url().match(/\/projects\/([^/?#]+)/)?.[1];
  result.created = { id: createdId, code };

  const settingsUrl = `${BASE}/projects/${createdId}/settings`;
  let foundBtn = false;
  for (let i = 0; i < 12; i++) {
    await page.goto(settingsUrl, { waitUntil: "domcontentloaded" });
    const n = await page.getByTestId("mark-project-complete").count();
    if (n) {
      foundBtn = true;
      break;
    }
    await page.waitForTimeout(500);
  }
  if (!foundBtn) {
    throw new Error(`complete button missing on ${page.url()}`);
  }
  await page.getByTestId("mark-project-complete").click();
  await page.getByRole("dialog").waitFor({ timeout: 8000 });
  const gen = page.getByTestId("generate-final-report");
  if (await gen.count()) await gen.check();
  result.shots.confirmChecked = await shot(page, "complete-generate.png");
  await page.getByRole("button", { name: /mark complete/i }).click();

  const load = page.locator("[data-generate-progress]");
  const loadVisible = await load
    .first()
    .waitFor({ timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (loadVisible) {
    result.shots.generateModal = await shot(page, "generate-modal.png");
    await page.waitForURL((u) => u.pathname.includes("/reports"), {
      timeout: 60000,
    });
    result.shots.finalReport = await shot(page, "final-report.png");
  } else {
    await page.getByTestId("completion-snapshot").waitFor({ timeout: 20000 });
  }

  await page.goto(`${BASE}/projects/${createdId}/settings`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("completion-snapshot").waitFor({ timeout: 15000 });
  await page.getByTestId("completion-snapshot").scrollIntoViewIfNeeded();
  result.shots.snapshot = await shot(page, "completion-snapshot.png");
  result.after.snapshot = true;
  result.after.completeBtn = await page.getByTestId("mark-project-complete").count();
  result.after.headerStatus = await page
    .locator("[data-testid='project-workspace-header']")
    .innerText();
  result.after.headerCompleted = /completed/i.test(result.after.headerStatus);

  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const portfolioText = await page.locator("main").innerText();
  result.after.onPortfolio = portfolioText.includes(code);
  result.shots.portfolio = await shot(page, "portfolio.png");

  await page.goto(`${BASE}/my-work`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const workText = await page.locator("main").innerText();
  const queue = workText.split("Notifications")[0] ?? workText;
  result.after.onMyWork = queue.includes(code);
  result.after.notified = /marked complete/i.test(workText);
  result.shots.myWork = await shot(page, "my-work.png");

  await page.goto(`${BASE}/projects?status=completed`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(400);
  result.after.onCompletedView = (await page.locator("main").innerText()).includes(
    code
  );
  result.shots.completedList = await shot(page, "projects-completed.png");

  await page.goto(`${BASE}/projects/${createdId}/documents`, {
    waitUntil: "domcontentloaded",
  });
  result.after.documentsOk = page.url().includes("/documents");
  result.shots.documents = await shot(page, "documents-kept.png");

  await page.goto(`${BASE}/projects/${createdId}/procurement`, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  }).catch(() => null);
  if (page.url().includes("/procurement")) {
    result.shots.procurement = await shot(page, "procurement-closeout.png");
  }

  if (createdId) {
    await deleteIfPresent(createdId);
    await page.goto(`${BASE}/projects?status=completed`, {
      waitUntil: "domcontentloaded",
    });
    result.after.leftover = (await page.locator("main").innerText()).includes(code);
  }

  result.ok =
    result.chag.button === 1 &&
    result.chag.generate === 1 &&
    result.after.snapshot === true &&
    result.after.completeBtn === 0 &&
    result.after.headerCompleted === true &&
    result.after.onPortfolio === false &&
    result.after.onMyWork === false &&
    result.after.notified === true &&
    result.after.onCompletedView === true &&
    result.after.documentsOk === true &&
    result.after.leftover === false;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
}

const qaPath = path.join(OUT, "qa.json");
fs.writeFileSync(qaPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
