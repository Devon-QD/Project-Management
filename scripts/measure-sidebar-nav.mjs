/**
 * Soft-nav latency for every Main sidebar link + idle POST spam check.
 * Usage: node /tmp/measure-sidebar-nav.mjs [baseURL] [label] [outJson]
 */
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const baseURL = process.argv[2] ?? "http://127.0.0.1:3000";
const label = process.argv[3] ?? "baseline";
const outPath = process.argv[4] ?? `/tmp/pm-tu-nav-${label}.json`;

async function login(page) {
  await page.goto(`${baseURL}/login`, { waitUntil: "networkidle" });
  // Prefer d3serv if demo changed; fall back to pm@
  const email = page.getByLabel("Email");
  await email.fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 }),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  // MFA?
  if (page.url().includes("/mfa") || page.url().includes("/login")) {
    const code = page.getByLabel(/code|otp|mfa/i);
    if (await code.count()) {
      await code.fill("123456");
      await Promise.all([
        page.waitForURL((u) => !u.pathname.includes("/login") && !u.pathname.includes("/mfa"), { timeout: 30_000 }),
        page.getByRole("button", { name: /verify|continue|sign/i }).click(),
      ]);
    }
  }
  await page.waitForLoadState("networkidle");
}

async function discoverLinks(page) {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Main"]');
    if (!nav) return [];
    return [...nav.querySelectorAll("a[href]")].map((a) => ({
      href: a.getAttribute("href"),
      label: (a.getAttribute("title") || a.textContent || "").trim(),
    }));
  });
}

async function timeNav(page, href) {
  let posts = 0;
  const onReq = (req) => {
    if (req.method() === "POST") posts += 1;
  };
  page.on("request", onReq);
  const t0 = Date.now();
  await page.locator(`nav[aria-label="Main"] a[href="${href}"]`).first().click();
  await page.waitForURL((u) => {
    const p = u.pathname;
    if (href === "/") return p === "/";
    return p === href || p.startsWith(`${href}/`);
  }, { timeout: 60_000 });
  await page.waitForTimeout(50);
  const ms = Date.now() - t0;
  page.off("request", onReq);
  return { ms, posts };
}

async function countPostsDuringMouse(page, moves = 50) {
  let posts = 0;
  const onReq = (req) => {
    if (req.method() === "POST") posts += 1;
  };
  page.on("request", onReq);
  const box = await page.locator("body").boundingBox();
  for (let i = 0; i < moves; i++) {
    await page.mouse.move(
      (box?.x ?? 0) + 40 + (i % 20) * 12,
      (box?.y ?? 0) + 80 + (i % 15) * 8
    );
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(300);
  page.off("request", onReq);
  return posts;
}

async function runPass(page, links, passName) {
  const rows = [];
  for (const r of links) {
    const res = await timeNav(page, r.href);
    rows.push({ pass: passName, ...r, ...res });
    console.log(`  ${passName} ${r.label} (${r.href}): ${res.ms}ms posts=${res.posts}`);
  }
  return rows;
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();

let totalPosts = 0;
const postSamples = [];
page.on("request", (req) => {
  if (req.method() === "POST") {
    totalPosts += 1;
    postSamples.push(req.url().slice(0, 120));
  }
});

// SW state after load
console.log(`Measuring against ${baseURL} [${label}]`);
await login(page);

const swState = await page.evaluate(async () => {
  if (!("serviceWorker" in navigator)) return { supported: false };
  const regs = await navigator.serviceWorker.getRegistrations();
  return {
    supported: true,
    controller: Boolean(navigator.serviceWorker.controller),
    registrations: regs.length,
    scriptURLs: regs.map((r) => r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || null),
  };
});
console.log("SW state:", JSON.stringify(swState));

const links = await discoverLinks(page);
console.log("Sidebar links:", JSON.stringify(links));

const mousePosts = await countPostsDuringMouse(page, 50);
console.log(`50 mouse moves → POST count: ${mousePosts}`);

const first = await runPass(page, links, "first");
const warm = await runPass(page, links, "warm");

const avg = (rows) =>
  Math.round(rows.reduce((s, r) => s + r.ms, 0) / Math.max(rows.length, 1));

const result = {
  label,
  baseURL,
  at: new Date().toISOString(),
  swState,
  links,
  mouseMoves50Posts: mousePosts,
  totalPosts,
  postSamples: postSamples.slice(0, 20),
  firstPassAvgMs: avg(first),
  warmPassAvgMs: avg(warm),
  first,
  warm,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(`\nWrote ${outPath}`);
console.log(
  `Summary: firstAvg=${result.firstPassAvgMs}ms warmAvg=${result.warmPassAvgMs}ms mousePosts=${mousePosts} totalPosts=${totalPosts}`
);

await browser.close();
