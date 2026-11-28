/** Verify global search sits in the top bar, immediately before the bell. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.TOPBAR_SEARCH_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/topbar-search.png"
  );

const PAGES = [
  { path: "/", expectTitle: "Portfolio" },
  { path: "/projects", expectTitle: "Projects" },
  { path: "/my-work", expectTitle: "My work" },
  { path: "/procurement", expectTitle: "Procurement" },
  { path: "/directory", expectTitle: "Directory" },
  { path: "/settings", expectTitle: "Settings" },
  { path: "/inbox", expectTitle: "Inbox" },
];

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

function inspect() {
  const round1 = (n) => Math.round(n * 10) / 10;
  const topbar = document.querySelector("[data-slot='top-bar']");
  const searches = [
    ...document.querySelectorAll("[data-slot='header-search']"),
  ];
  const pageHeader = document.querySelector("[data-slot='page-header']");
  const name = document.querySelector("[data-slot='page-header-name']");
  const search = searches[0];
  const bell = topbar?.querySelector("button[aria-label^='Notifications']");
  const profile = topbar?.querySelector("[data-testid='profile-badge']");
  const searchRect = search?.getBoundingClientRect();
  const bellRect = bell?.getBoundingClientRect();
  const profileRect = profile?.getBoundingClientRect();
  const nameRect = name?.getBoundingClientRect();
  const cs = search ? getComputedStyle(search) : null;
  const gapSearchBell =
    searchRect && bellRect ? round1(bellRect.left - searchRect.right) : null;
  const gapBellProfile =
    bellRect && profileRect
      ? round1(profileRect.left - bellRect.right)
      : null;
  return {
    path: location.pathname,
    title: name?.textContent?.trim() ?? null,
    searchCount: searches.length,
    inTopBar: Boolean(topbar && search && topbar.contains(search)),
    inPageHeader: Boolean(pageHeader && search && pageHeader.contains(search)),
    beforeBell:
      searchRect && bellRect ? searchRect.right <= bellRect.left + 1 : false,
    beforeProfile:
      bellRect && profileRect ? bellRect.right <= profileRect.left + 1 : false,
    orderOk:
      searchRect && bellRect && profileRect
        ? searchRect.left < bellRect.left && bellRect.left < profileRect.left
        : false,
    gapSearchBell,
    gapBellProfile,
    searchW: searchRect ? round1(searchRect.width) : null,
    searchH: searchRect ? round1(searchRect.height) : null,
    titleY: nameRect ? round1(nameRect.top) : null,
    searchY: searchRect ? round1(searchRect.top) : null,
    borderRadius: cs?.borderRadius ?? null,
    boxShadow: cs?.boxShadow ?? null,
    backdropFilter: cs?.backdropFilter || cs?.webkitBackdropFilter || null,
  };
}

function isSquare(radius) {
  return /^0px( 0px){0,3}$/.test(radius || "") || radius === "0px";
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = { ok: false, out: OUT, pages: {}, project: null, palette: null };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  for (const spec of PAGES) {
    await page.goto(`${BASE}${spec.path}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
    });
    await page.locator("[data-slot='header-search']").waitFor({
      timeout: 15000,
    });
    const info = await page.evaluate(inspect);
    result.pages[spec.path] = info;

    if (info.title !== spec.expectTitle) {
      throw new Error(
        `${spec.path} title ${JSON.stringify(info.title)} != ${spec.expectTitle}`
      );
    }
    if (info.searchCount !== 1) {
      throw new Error(`${spec.path} search count ${info.searchCount} != 1`);
    }
    if (!info.inTopBar) {
      throw new Error(`${spec.path} search is not inside the top bar`);
    }
    if (info.inPageHeader) {
      throw new Error(`${spec.path} search is still on the page header`);
    }
    if (!info.orderOk || !info.beforeBell) {
      throw new Error(`${spec.path} search is not immediately before the bell`);
    }
    if (!info.beforeProfile) {
      throw new Error(`${spec.path} bell is not before the profile badge`);
    }
    if (info.gapSearchBell == null || info.gapSearchBell < 10 || info.gapSearchBell > 24) {
      throw new Error(
        `${spec.path} search↔bell gap off: ${info.gapSearchBell}`
      );
    }
    if (info.gapBellProfile == null || info.gapBellProfile < 4 || info.gapBellProfile > 16) {
      throw new Error(
        `${spec.path} bell↔profile gap off: ${info.gapBellProfile}`
      );
    }
    if (!isSquare(info.borderRadius)) {
      throw new Error(`${spec.path} search not square: ${info.borderRadius}`);
    }
    if (info.boxShadow && info.boxShadow !== "none") {
      throw new Error(`${spec.path} search still has float shadow: ${info.boxShadow}`);
    }
    if (/blur\(/.test(info.backdropFilter || "")) {
      throw new Error(
        `${spec.path} search still frosted: ${info.backdropFilter}`
      );
    }
  }

  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.locator("[data-slot='header-search']").waitFor({ timeout: 15000 });
  await page.locator("[data-slot='header-search']").click();
  const paletteInput = page.getByLabel("Command search");
  await paletteInput.waitFor({ timeout: 8000 });
  result.palette = { openedByClick: true };
  await page.keyboard.press("Escape");
  await paletteInput.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await page.keyboard.press("Control+K");
  await paletteInput.waitFor({ timeout: 8000 });
  result.palette.openedByShortcut = true;
  await page.keyboard.press("Escape");

  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const projectHref = await page.evaluate(() => {
    const a = [...document.querySelectorAll('a[href^="/projects/"]')].find(
      (el) => {
        const href = el.getAttribute("href") ?? "";
        return /^\/projects\/(?!new(?:\/|$))[^/]+$/.test(href);
      }
    );
    return a?.getAttribute("href") ?? null;
  });
  if (projectHref) {
    await page.goto(`${BASE}${projectHref}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.locator("[data-slot='header-search']").waitFor({
      timeout: 15000,
    });
    result.project = await page.evaluate(inspect);
    if (result.project.searchCount !== 1) {
      throw new Error(
        `project workspace search count ${result.project.searchCount} != 1`
      );
    }
    if (!result.project.inTopBar || result.project.inPageHeader) {
      throw new Error("project workspace search not only in the top bar");
    }
    if (!result.project.orderOk || !result.project.beforeBell) {
      throw new Error("project workspace search not immediately before the bell");
    }

    const budgetHref = `${projectHref}/budget`;
    await page.goto(`${BASE}${budgetHref}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.locator("[data-slot='header-search']").waitFor({
      timeout: 15000,
    });
    const nested = await page.evaluate(inspect);
    result.projectBudget = nested;
    if (nested.searchCount !== 1 || !nested.inTopBar || nested.inPageHeader) {
      throw new Error(
        `nested budget search misplaced: count ${nested.searchCount}`
      );
    }
  }

  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });
  await page.locator("[data-slot='top-bar']").waitFor({ timeout: 15000 });
  await page.screenshot({
    path: OUT,
    fullPage: false,
    clip: { x: 0, y: 0, width: 1440, height: 160 },
  });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 400) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }
  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    await page.screenshot({
      path: OUT.replace(/\.png$/, "-error.png"),
      fullPage: false,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
