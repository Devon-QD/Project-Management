/**
 * PM-143 smoke: create → delete (confirm) from list → gone from portfolio + /projects.
 * Delete lives on project Settings (not workspace header) plus the list ⋮ menu.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `PM143 Delete ${stamp}`;
const CODE = `D143${stamp.slice(0, 3)}`;

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())));
});
const page = await context.newPage();
const result = {
  ok: false,
  name: NAME,
  code: CODE,
  createdId: null,
  listHadDelete: false,
  headerHadDelete: false,
  settingsHadDelete: false,
  confirmOpened: false,
  deletedFromList: false,
  goneFromPortfolio: false,
  goneFromProjects: false,
  errors: [],
};

try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    if (!("caches" in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  });

  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });

  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  const radios = page.locator('input[name="template_id"]');
  if ((await radios.count()) === 0) throw new Error("no templates");
  await radios.nth(0).check();
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(NAME);
  await page.getByLabel(/Code/).fill(CODE);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByRole("button", { name: /Create project/i }).click();
  await page.waitForURL(/\/projects\/[^/]+\/dashboard/, { timeout: 20000 });
  result.createdId = page.url().match(/\/projects\/([^/]+)\//)?.[1] ?? null;

  // Workspace header: Delete must not appear on overview
  await page.goto(`${BASE}/projects/${result.createdId}`, {
    waitUntil: "networkidle",
  });
  result.headerHadDelete =
    (await page.getByTestId("delete-project").count()) > 0;
  if (result.headerHadDelete) {
    throw new Error("delete control still on project workspace header");
  }

  // Settings: Delete present
  await page.goto(`${BASE}/projects/${result.createdId}/settings`, {
    waitUntil: "networkidle",
  });
  const settingsDelete = page.getByTestId("delete-project");
  result.settingsHadDelete = (await settingsDelete.count()) > 0;
  if (!result.settingsHadDelete) throw new Error("settings delete missing");

  // List: Delete lives in the row ⋮ menu
  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  const row = page.locator("tr", { hasText: CODE });
  await row.waitFor({ timeout: 10000 });
  const overflow = row.getByTestId("projects-row-menu");
  if ((await overflow.count()) !== 1) throw new Error("list overflow missing");
  await overflow.click();
  const listDelete = page.getByTestId("projects-row-delete");
  result.listHadDelete = (await listDelete.count()) > 0;
  if (!result.listHadDelete) throw new Error("list delete menu item missing");

  await listDelete.click();
  const confirm = page.getByRole("button", { name: /Delete project/i });
  await confirm.waitFor({ timeout: 5000 });
  result.confirmOpened = true;
  await confirm.click();
  await page.waitForURL(/\/projects\/?(\?|$)/, { timeout: 15000 });
  result.deletedFromList = true;

  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  const projectsText = await page.locator("#main-content").innerText();
  result.goneFromProjects =
    !projectsText.includes(NAME) && !projectsText.includes(CODE);

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const portfolioText = await page.locator("#main-content").innerText();
  result.goneFromPortfolio =
    !portfolioText.includes(NAME) && !portfolioText.includes(CODE);

  result.ok = Boolean(
    result.createdId &&
      result.listHadDelete &&
      !result.headerHadDelete &&
      result.settingsHadDelete &&
      result.confirmOpened &&
      result.deletedFromList &&
      result.goneFromProjects &&
      result.goneFromPortfolio
  );
} catch (e) {
  result.errors.push(String(e?.stack || e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
