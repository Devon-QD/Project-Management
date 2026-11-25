/**
 * Nav snappy measure: click→URL latency + idle-timeout POST spam.
 * Usage: node scripts/measure-nav.mjs [baseURL] [label]
 */
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const baseURL = process.argv[2] ?? "http://127.0.0.1:3010";
const label = process.argv[3] ?? "measure";
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", ".nav-measure");
mkdirSync(outDir, { recursive: true });

const ROUTES = [
  { name: "Projects", href: "/projects" },
  { name: "My work", href: "/my-work" },
  { name: "Directory", href: "/directory" },
  { name: "Procurement", href: "/procurement" },
  { name: "Settings", href: "/settings/email" },
  { name: "Portfolio", href: "/" },
];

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

async function timeNav(page, href) {
  const posts = [];
  const onReq = (req) => {
    if (req.method() === "POST") posts.push({ url: req.url(), t: Date.now() });
  };
  page.on("request", onReq);
  const t0 = Date.now();
  await page.locator(`nav[aria-label="Main"] a[href="${href}"]`).click();
  await page.waitForURL((u) => {
    const p = u.pathname;
    if (href === "/") return p === "/";
    return p === href || p.startsWith(`${href}/`);
  }, { timeout: 60_000 });
  // Wait until main content settles a bit (skeleton → page)
  await page.waitForTimeout(50);
  const ms = Date.now() - t0;
  page.off("request", onReq);
  return { ms, posts: posts.length };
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
  await page.waitForTimeout(200);
  page.off("request", onReq);
  return posts;
}

async function runPass(page, passName) {
  const rows = [];
  for (const r of ROUTES) {
    // Prefer sidebar link; Settings may point at /settings — fall back to direct goto timing
    const link = page.locator(`nav[aria-label="Main"] a[href="${r.href}"]`);
    const alt = page.locator(`nav[aria-label="Main"] a[href="/settings"]`);
    let ms;
    let posts = 0;
    if (await link.count()) {
      const res = await timeNav(page, r.href);
      ms = res.ms;
      posts = res.posts;
    } else if (r.name === "Settings" && (await alt.count())) {
      const postsArr = [];
      const onReq = (req) => {
        if (req.method() === "POST") postsArr.push(1);
      };
      page.on("request", onReq);
      const t0 = Date.now();
      await alt.first().click();
      await page.waitForTimeout(800);
      ms = Date.now() - t0;
      posts = postsArr.length;
      page.off("request", onReq);
      // recover to a known good page if 404
      if (!page.url().includes("/settings")) {
        await page.goto(`${baseURL}/settings/email`, { waitUntil: "domcontentloaded" });
      }
    } else {
      const t0 = Date.now();
      await page.goto(`${baseURL}${r.href}`, { waitUntil: "domcontentloaded" });
      ms = Date.now() - t0;
    }
    rows.push({ pass: passName, name: r.name, href: r.href, ms, postsDuringNav: posts });
    console.log(`  ${passName} ${r.name}: ${ms}ms (posts=${posts})`);
  }
  return rows;
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();

let totalPosts = 0;
page.on("request", (req) => {
  if (req.method() === "POST") totalPosts += 1;
});

console.log(`Measuring against ${baseURL} [${label}]`);
await login(page);

const mousePosts = await countPostsDuringMouse(page, 50);
console.log(`50 mouse moves → POST count: ${mousePosts}`);

const first = await runPass(page, "first");
const warm = await runPass(page, "warm");

const avg = (rows) =>
  Math.round(rows.reduce((s, r) => s + r.ms, 0) / Math.max(rows.length, 1));

const result = {
  label,
  baseURL,
  at: new Date().toISOString(),
  mouseMoves50Posts: mousePosts,
  totalPosts,
  firstPassAvgMs: avg(first),
  warmPassAvgMs: avg(warm),
  first,
  warm,
};

const outPath = join(outDir, `${label}.json`);
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(`\nWrote ${outPath}`);
console.log(
  `Summary: firstAvg=${result.firstPassAvgMs}ms warmAvg=${result.warmPassAvgMs}ms mousePosts=${mousePosts} totalPosts=${totalPosts}`
);

await browser.close();
