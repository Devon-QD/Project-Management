/** Capture sidebar-version.png — header version right of org name, above divider. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT =
  process.env.SIDEBAR_VERSION_SHOT ??
  path.join(STORE, "media/sidebar-version.png");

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
const result = { ok: false, out: OUT, health: null, header: null };

try {
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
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

  const version = sidebar.locator(".pm-sidebar-version");
  await version.waitFor({ timeout: 5000 });

  result.header = await sidebar.evaluate((el) => {
    const header = el.querySelector(":scope > div");
    const name = header?.querySelector(".font-heading");
    const ver = header?.querySelector(".pm-sidebar-version");
    const footer = el.querySelector(".pm-sidebar-footer");
    const cs = ver ? getComputedStyle(ver) : null;
    const headerBox = header?.getBoundingClientRect();
    const verBox = ver?.getBoundingClientRect();
    const nameBox = name?.getBoundingClientRect();
    return {
      name: name?.textContent?.trim() ?? null,
      version: ver?.textContent?.trim() ?? null,
      footer: footer?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      borderRadius: cs?.borderRadius ?? null,
      background: cs?.backgroundColor ?? null,
      fontSize: cs?.fontSize ?? null,
      opacity: cs?.opacity ?? null,
      color: cs?.color ?? null,
      headerBottom: headerBox ? Math.round(headerBox.bottom) : null,
      versionRightOfName:
        nameBox && verBox ? verBox.left >= nameBox.right - 1 : false,
      versionInHeader:
        headerBox && verBox
          ? verBox.top >= headerBox.top && verBox.bottom <= headerBox.bottom + 1
          : false,
    };
  });

  const sidebarBox = await sidebar.boundingBox();
  if (!sidebarBox) throw new Error("sidebar bounding box missing");
  await page.screenshot({
    path: OUT,
    fullPage: false,
    clip: {
      x: Math.max(0, sidebarBox.x - 8),
      y: Math.max(0, sidebarBox.y - 8),
      width: Math.min(360, sidebarBox.width + 24),
      height: 220,
    },
  });

  const v = result.header.version ?? "";
  const square = /^0px( 0px){0,3}$/.test(result.header.borderRadius ?? "") ||
    result.header.borderRadius === "0px";
  const muted = /rgba?\(/i.test(result.header.color ?? "");
  const noBadgeBg =
    !result.header.background ||
    result.header.background === "rgba(0, 0, 0, 0)" ||
    result.header.background === "transparent";

  if (!/^v\d+\.\d+\.\d+/.test(v)) throw new Error(`bad header version: ${v}`);
  if (!result.header.versionRightOfName) throw new Error("version not right of name");
  if (!result.header.versionInHeader) throw new Error("version not in header");
  if (!square) throw new Error(`rounded version: ${result.header.borderRadius}`);
  if (!noBadgeBg) throw new Error(`version looks like a badge: ${result.header.background}`);
  if (!muted) throw new Error(`version color not muted: ${result.header.color}`);

  result.ok = true;
} finally {
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
