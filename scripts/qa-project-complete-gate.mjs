/**
 * Hard gate: cannot mark complete while live tasks are incomplete.
 * Screenshots to media/project-complete/. No sample insert. Does not complete CHAG.
 * Login: d3serv@outlook.com / Password1 (MFA off).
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
  errors: [],
};

try {
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.version = health.version ?? health?.ok;

  await login(page);

  await page.goto(`${BASE}/projects/${CHAG}/settings`, {
    waitUntil: "domcontentloaded",
  });
  const zone = page.getByTestId("project-complete-zone");
  await zone.waitFor({ timeout: 15000 });
  await zone.scrollIntoViewIfNeeded();
  result.chag.button = await page.getByTestId("mark-project-complete").count();
  const list = zone.getByTestId("complete-incomplete-tasks");
  await list.waitFor({ timeout: 8000 });
  result.chag.listText = (await list.innerText()).replace(/\s+/g, " ").trim();
  result.chag.countText = (
    await zone.getByTestId("complete-incomplete-count").innerText()
  )
    .replace(/\s+/g, " ")
    .trim();
  result.shots.settingsIncomplete = await shot(page, "settings-incomplete.png");

  await page.getByTestId("mark-project-complete").click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 8000 });
  result.chag.dialogList = await dialog
    .getByTestId("complete-incomplete-tasks")
    .count();
  result.shots.confirmIncomplete = await shot(page, "complete-confirm-incomplete.png");

  await dialog.getByRole("button", { name: /mark complete/i }).click();
  const err = dialog.getByTestId("complete-project-error");
  await err.waitFor({ timeout: 15000 });
  result.chag.error = (await err.innerText()).replace(/\s+/g, " ").trim();
  result.chag.dialogListAfter = await dialog
    .getByTestId("complete-incomplete-tasks")
    .count();
  result.shots.refuse = await shot(page, "complete-refuse.png");
  await dialog.getByRole("button", { name: /^cancel$/i }).click();

  await page.goto(`${BASE}/projects/${CHAG}`, { waitUntil: "domcontentloaded" });
  const header = page.locator("[data-testid='project-workspace-header']");
  await header.waitFor({ timeout: 15000 });
  result.chag.headerStatus = await header.innerText();
  result.chag.stillActive = /active/i.test(result.chag.headerStatus);
  result.chag.notCompleted = !/completed/i.test(result.chag.headerStatus);
  result.shots.chagStillActive = await shot(page, "chag-still-active.png");

  result.ok =
    result.chag.button === 1 &&
    /remaining/i.test(result.chag.countText) &&
    result.chag.dialogList === 1 &&
    /cannot mark complete/i.test(result.chag.error) &&
    result.chag.dialogListAfter === 1 &&
    result.chag.stillActive === true &&
    result.chag.notCompleted === true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
}

const qaPath = path.join(OUT, "qa-gate.json");
fs.writeFileSync(qaPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
