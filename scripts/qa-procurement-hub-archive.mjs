/**
 * QA: procurement hub % complete, incomplete first, archive completed.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const CODE = `QAHUB${stamp}`;
const NAME = `QA Hub Archive ${stamp}`;
const PKG = `QA complete pkg ${stamp}`;
const SCREENSHOT =
  process.env.HUB_ARCHIVE_SCREENSHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-hub-archive.png"
  );

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const result = {
  ok: false,
  code: CODE,
  screenshot: SCREENSHOT,
  projectId: null,
  pctOnCard: null,
  incompleteFirst: false,
  archiveVisible: false,
  squareProgress: false,
  archivedGone: false,
  packagesKept: false,
  banner: false,
  errors: [],
};

async function loginAdmin() {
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
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

try {
  await loginAdmin();
  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  await page.locator('input[name="template_id"]').first().check();
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(NAME);
  await page.getByLabel("Code (optional)").fill(CODE);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByRole("button", { name: /New project/i }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]+/, { timeout: 20000 });
  const projectId = page.url().match(/\/projects\/([^/]+)/)?.[1] ?? null;
  result.projectId = projectId;

  await page.goto(`${BASE}/projects/${projectId}/procurement`, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  await page.getByTestId("new-package").first().waitFor({ timeout: 15000 });
  if (!(await page.getByTestId("create-package-form").count())) {
    await page.getByTestId("new-package").first().click();
    await page.getByTestId("create-package-form").waitFor({ timeout: 8000 });
  }
  const titleInput = page.locator('input[name="title"]');
  await titleInput.fill(PKG);
  const createBtn = page.getByRole("button", { name: /^Create package$/i });
  await createBtn.waitFor({ state: "visible" });
  await createBtn.click();
  await page.getByRole("heading", { name: PKG }).waitFor({ timeout: 20000 });

  await page.getByTestId("complete-all-steps").click();
  await page.getByTestId("kpi-overall-pct").filter({ hasText: "100%" }).waitFor({
    timeout: 20000,
  });

  await page.goto(`${BASE}/procurement`, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  const cards = page.getByTestId("procurement-hub-cards").locator("[data-testid^='hub-card-']");
  await cards.first().waitFor({ timeout: 15000 });
  const completeFlags = await cards.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-complete"))
  );
  const firstIncomplete = completeFlags.findIndex((v) => v === "false");
  const firstComplete = completeFlags.findIndex((v) => v === "true");
  result.incompleteFirst =
    firstIncomplete === -1 || firstComplete === -1 || firstIncomplete < firstComplete;

  const doneCard = page.getByTestId(`hub-card-${projectId}`);
  await doneCard.waitFor({ timeout: 10000 });
  result.pctOnCard = await doneCard.getAttribute("data-pct");
  result.archiveVisible = (await doneCard.getByTestId("hub-archive").count()) === 1;

  const radius = await doneCard
    .locator('[role="progressbar"]')
    .first()
    .evaluate((el) => getComputedStyle(el).borderRadius);
  result.squareProgress = radius === "0px" || radius === "0";

  fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
  await page.screenshot({ path: SCREENSHOT, fullPage: true });

  await doneCard.getByTestId("hub-archive").click();
  await page.getByRole("dialog").getByRole("button", { name: /^Archive$/ }).click();
  await page.getByTestId(`hub-card-${projectId}`).waitFor({ state: "detached", timeout: 15000 });
  result.archivedGone = (await page.getByTestId(`hub-card-${projectId}`).count()) === 0;

  await page.goto(`${BASE}/projects/${projectId}/procurement`, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  result.packagesKept = (await page.getByRole("heading", { name: PKG }).count()) === 1;
  result.banner = (await page.getByTestId("hub-archived-banner").count()) === 1;

  result.ok =
    Boolean(projectId) &&
    result.pctOnCard === "100" &&
    result.incompleteFirst &&
    result.archiveVisible &&
    result.squareProgress &&
    result.archivedGone &&
    result.packagesKept &&
    result.banner;
} catch (e) {
  result.errors.push(String(e));
  try {
    fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
    await page.screenshot({ path: SCREENSHOT, fullPage: true });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
