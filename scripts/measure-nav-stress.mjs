/**
 * Stress: idle mouse flood during soft-nav + optional dirty SW.
 * Usage: node scripts/measure-nav-stress.mjs [baseURL] [label] [--dirty-sw]
 */
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const baseURL = process.argv[2] ?? "http://127.0.0.1:3000";
const label = process.argv[3] ?? "stress";
const dirtySw = process.argv.includes("--dirty-sw");
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", ".nav-measure");
mkdirSync(outDir, { recursive: true });

async function login(page) {
  await page.goto(`${baseURL}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 }),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  await page.waitForLoadState("networkidle");
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });

if (dirtySw) {
  // Plant a controlling SW that delays all fetches by 200ms
  await context.addInitScript(() => {
    // no-op; registration happens after
  });
}

const page = await context.newPage();
let totalPosts = 0;
page.on("request", (req) => {
  if (req.method() === "POST") totalPosts += 1;
});

console.log(`Stress measure ${baseURL} [${label}] dirtySw=${dirtySw}`);
await login(page);

if (dirtySw) {
  // Serve a synthetic SW via page.evaluate registration of blob? Can't for SW.
  // Instead navigate to /sw.js and use serviceWorker.register if file exists.
  await page.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const r of regs) await r.unregister();
    try {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
    } catch (e) {
      console.log("SW register failed", String(e));
    }
  });
  // Reload so SW can claim
  await page.reload({ waitUntil: "networkidle" });
  // May need login again if session cookie ok - should stay
  if (page.url().includes("/login")) await login(page);
}

const swState = await page.evaluate(async () => {
  if (!("serviceWorker" in navigator)) return { supported: false };
  const regs = await navigator.serviceWorker.getRegistrations();
  return {
    controller: Boolean(navigator.serviceWorker.controller),
    registrations: regs.length,
    scriptURLs: regs.map((r) => r.active?.scriptURL || null),
  };
});
console.log("SW:", JSON.stringify(swState));

const links = await page.evaluate(() => {
  const nav = document.querySelector('nav[aria-label="Main"]');
  return [...nav.querySelectorAll("a[href]")].map((a) => ({
    href: a.getAttribute("href"),
    label: (a.getAttribute("title") || a.textContent || "").trim(),
  }));
});

// Flood mouse while navigating each link
const rows = [];
for (const pass of ["first", "warm"]) {
  for (const r of links) {
    let posts = 0;
    const onReq = (req) => {
      if (req.method() === "POST") posts += 1;
    };
    page.on("request", onReq);

    // Start mouse flood in parallel
    const flood = (async () => {
      const box = await page.locator("body").boundingBox();
      for (let i = 0; i < 40; i++) {
        await page.mouse.move(
          (box?.x ?? 0) + 30 + (i % 25) * 10,
          (box?.y ?? 0) + 60 + (i % 20) * 6
        );
        await page.waitForTimeout(15);
      }
    })();

    const t0 = Date.now();
    await page.locator(`nav[aria-label="Main"] a[href="${r.href}"]`).first().click();
    await page.waitForURL((u) => {
      const p = u.pathname;
      if (r.href === "/") return p === "/";
      return p === r.href || p.startsWith(`${r.href}/`);
    }, { timeout: 60_000 });
    const ms = Date.now() - t0;
    await flood;
    page.off("request", onReq);
    rows.push({ pass, ...r, ms, posts });
    console.log(`  ${pass} ${r.label}: ${ms}ms posts=${posts}`);
  }
}

// Idle-only flood (no nav)
let idlePosts = 0;
const onIdle = (req) => {
  if (req.method() === "POST") idlePosts += 1;
};
page.on("request", onIdle);
const box = await page.locator("body").boundingBox();
for (let i = 0; i < 80; i++) {
  await page.mouse.move((box?.x ?? 0) + 20 + (i % 30) * 8, (box?.y ?? 0) + 50 + (i % 25) * 5);
  await page.waitForTimeout(10);
}
await page.waitForTimeout(500);
page.off("request", onIdle);
console.log(`80 rapid mouse moves → posts=${idlePosts}`);

const avg = (pass) => {
  const subset = rows.filter((x) => x.pass === pass);
  return Math.round(subset.reduce((s, x) => s + x.ms, 0) / subset.length);
};

const result = {
  label,
  baseURL,
  dirtySw,
  at: new Date().toISOString(),
  swState,
  links,
  idlePosts80: idlePosts,
  totalPosts,
  firstPassAvgMs: avg("first"),
  warmPassAvgMs: avg("warm"),
  rows,
};
const outPath = join(outDir, `${label}.json`);
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(`Wrote ${outPath}`);
console.log(`Summary first=${result.firstPassAvgMs} warm=${result.warmPassAvgMs} idlePosts=${idlePosts}`);
await browser.close();
