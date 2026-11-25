/**
 * PM-143 smoke: create → delete (confirm) from list → gone from portfolio + /projects.
 * Also checks detail Delete button + confirm dialog.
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
  detailHadDelete: false,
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

  // Detail: Delete present
  await page.goto(`${BASE}/projects/${result.createdId}`, {
    waitUntil: "networkidle",
  });
  const detailDelete = page.getByTestId("delete-project");
  result.detailHadDelete = (await detailDelete.count()) > 0;

  // List: Delete present for our row
  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  const row = page.locator("tr", { hasText: CODE });
  await row.waitFor({ timeout: 10000 });
  const listDelete = row.getByTestId("delete-project");
  result.listHadDelete = (await listDelete.count()) > 0;
  if (!result.listHadDelete) throw new Error("list delete button missing");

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
      result.detailHadDelete &&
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
