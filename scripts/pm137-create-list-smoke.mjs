/**
 * PM-137 smoke: login → create project → assert visible on / and /projects.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `PM137 Create ${stamp}`;
const CODE = `P137${stamp.slice(0, 3)}`;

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
  portfolioHas: false,
  projectsHas: false,
  errors: [],
};

try {
  // Wipe any prior SW shell cache of `/` before auth.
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

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const portfolioText = await page.locator("#main-content").innerText();
  result.portfolioHas =
    portfolioText.includes(NAME) || portfolioText.includes(CODE);

  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  const projectsText = await page.locator("#main-content").innerText();
  result.projectsHas =
    projectsText.includes(NAME) || projectsText.includes(CODE);

  result.ok = Boolean(
    result.createdId && result.portfolioHas && result.projectsHas
  );
} catch (e) {
  result.errors.push(String(e?.stack || e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
