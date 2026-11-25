/**
 * Install old cache-first /sw.js, warm caches, then recover via retiring sw.js
 * + login Clear-Site-Data — still no private window.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `DirtySW Create ${stamp}`;
const CODE = `DW${stamp.slice(0, 3)}`;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm137-dirty-"));

const OLD_SW_V1 = `self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const req=event.request; if(req.method!=='GET') return;
  event.respondWith(caches.open('pm-tu-shell-v1').then(async cache=>{
    const hit=await cache.match(req); if(hit) return hit;
    const res=await fetch(req); if(res.ok){try{await cache.put(req,res.clone())}catch{}} return res;
  }));
});`;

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
  hadDirtySw: false,
  errors: [],
};

try {
  let serveOld = true;
  await page.route("**/sw.js", async (route) => {
    if (!serveOld) return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: OLD_SW_V1,
    });
  });

  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    for (const r of await navigator.serviceWorker.getRegistrations()) {
      await r.unregister();
    }
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  result.hadDirtySw = await page.evaluate(
    () => Boolean(navigator.serviceWorker.controller)
  );

  // Let retiring sw.js be fetched on update.
  serveOld = false;

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 20000 });
  await page.getByLabel(/Authenticator code|code/i).fill("123456");
  await page.getByRole("button", { name: /Verify/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 25000,
  });
  await page.waitForTimeout(2000);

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
