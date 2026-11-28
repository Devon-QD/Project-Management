/** Capture sidebar-footer-copyright.png — footer copyright only, version stays in header. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT =
  process.env.SIDEBAR_FOOTER_SHOT ??
  path.join(STORE, "media/sidebar-footer-copyright.png");

async function unlock(email) {
  const tokenPath = path.join(ROOT, ".data/backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = { ok: false, out: OUT, health: null, sidebar: null, error: null };

try {
  result.health = await fetch(`${BASE}/api/health`).then(async (r) => {
    const text = await r.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`health ${r.status}: ${text.slice(0, 200)}`);
    }
  });
  await unlock("d3serv@outlook.com");
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  const sidebar = page.locator("aside.pm-sidebar");
  await sidebar.waitFor({ timeout: 15000 });

  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    localStorage.setItem("theme", "light");
  });
  await page.waitForTimeout(250);

  result.sidebar = await sidebar.evaluate((el) => {
    const header = el.querySelector(":scope > div");
    const name = header?.querySelector(".font-heading");
    const ver = header?.querySelector(".pm-sidebar-version");
    const footer = el.querySelector(".pm-sidebar-footer");
    const footerCs = footer ? getComputedStyle(footer) : null;
    return {
      name: name?.textContent?.trim() ?? null,
      headerVersion: ver?.textContent?.trim() ?? null,
      footer: footer?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      footerTitle: footer?.getAttribute("title") ?? null,
      whiteSpace: footerCs?.whiteSpace ?? null,
    };
  });

  const sidebarBox = await sidebar.boundingBox();
  if (!sidebarBox) throw new Error("sidebar bounding box missing");
  const clipHeight = 200;
  await page.screenshot({
    path: OUT,
    fullPage: false,
    clip: {
      x: Math.max(0, sidebarBox.x - 8),
      y: Math.max(0, sidebarBox.y + sidebarBox.height - clipHeight),
      width: Math.min(360, sidebarBox.width + 24),
      height: clipHeight + 8,
    },
  });

  const footer = result.sidebar.footer ?? "";
  const headerV = result.sidebar.headerVersion ?? "";
  if (!/^v\d+\.\d+\.\d+/.test(headerV)) {
    throw new Error(`header version missing: ${headerV}`);
  }
  if (!/^©\s*\d{4}\s+Devon Dumas$/.test(footer)) {
    throw new Error(`footer not copyright-only: ${JSON.stringify(footer)}`);
  }
  if (/\bv\d/.test(footer) || /\bv\d/.test(result.sidebar.footerTitle ?? "")) {
    throw new Error(`version leaked into footer: ${footer} / ${result.sidebar.footerTitle}`);
  }

  result.ok = true;
} catch (err) {
  result.error = err instanceof Error ? err.message : String(err);
  throw err;
} finally {
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
