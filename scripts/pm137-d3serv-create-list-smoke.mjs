/**
 * PM-137: d3serv@outlook.com + MFA → create → must show on / and /projects
 * in a normal persistent context (no private window).
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `D3serv Create ${stamp}`;
const CODE = `D3${stamp.slice(0, 3)}`;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm137-d3serv-"));

const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true,
});
const page = context.pages()[0] || (await context.newPage());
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
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 20000 });
  await page.getByLabel(/Authenticator code|code/i).fill("123456");
  await page.getByRole("button", { name: /Verify/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 25000,
  });
  // Allow one SW-purge reload if it happens
  await page.waitForTimeout(2000);
  if (page.url().includes("/login")) {
    await page.getByLabel("Email").fill("d3serv@outlook.com");
    await page.getByLabel("Password").fill("Password1");
    await page.getByRole("button", { name: /sign in|log in/i }).click();
    await page.waitForURL(/\/login\/mfa/, { timeout: 20000 });
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /Verify/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 25000,
    });
  }

  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  await page.locator('input[name="template_id"]').nth(0).check();
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(NAME);
  await page.getByLabel(/Code/).fill(CODE);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByRole("button", { name: /Create project/i }).click();
  await page.waitForURL(/\/projects\/[^/]+\/dashboard/, { timeout: 30000 });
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
  await context.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
