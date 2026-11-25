import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const baseURL = process.argv[2] ?? "http://127.0.0.1:3000";
const shotDir =
  process.argv[3] ??
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/pm-tu-single-appshell";
const expectedStamp = process.env.EXPECTED_STAMP ?? "";
mkdirSync(shotDir, { recursive: true });

const SIDEBAR = [
  "/",
  "/projects",
  "/my-work",
  "/procurement",
  "/directory",
  "/settings",
];

const FROST_KEY = (s) =>
  JSON.stringify({
    backdropFilter: s.backdropFilter,
    backgroundColor: s.backgroundColor,
    backgroundImage: s.backgroundImage,
    sidebarToken: s.sidebarToken,
    boxShadow: s.boxShadow,
    borderRadius: s.borderRadius,
    primary: s.primary,
    sidebarPrimary: s.sidebarPrimary,
  });

/** Original tip frost: blur(20px) saturate(1.15) + translucent white panel + teal mark. */
function tipFrostVisible(frostStyle) {
  const bf = String(frostStyle?.backdropFilter || "");
  if (!/blur\(20px\)/.test(bf) || !/saturate\(1\.15\)/.test(bf)) return false;
  if (frostStyle?.sidebarPrimary !== "#0f766e") return false;
  if (frostStyle?.primary !== "#0f766e") return false;
  const token = String(frostStyle?.sidebarToken || "").trim().toLowerCase();
  if (token === "#ffffff" || token === "#fff") return true;
  const bg = String(frostStyle?.backgroundColor || "");
  // color(srgb 1 1 1 / ~0.78) or rgba(255,255,255,~0.78)
  if (/color\(\s*srgb\s+1(?:\.0+)?\s+1(?:\.0+)?\s+1(?:\.0+)?\s*\/\s*0\.7[2-9]/i.test(bg)) {
    return true;
  }
  if (/rgba?\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0\.7[2-9]/i.test(bg)) return true;
  return false;
}

/** Reject heavy teal panel wash (PM-145 style). */
function heavyTealWash(frostStyle) {
  const bf = String(frostStyle?.backdropFilter || "");
  if (/saturate\(1\.5/.test(bf) || /blur\(22px\)/.test(bf)) return true;
  const img = String(frostStyle?.backgroundImage || "");
  if (/linear-gradient/i.test(img) && /0\.(3[0-9]|4[0-2])/.test(img)) return true;
  const token = String(frostStyle?.sidebarToken || "");
  if (/38%\s*,\s*#fff/i.test(token) || /primary\)\s*38%/i.test(token)) return true;
  return false;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const results = [];
  let anyStale = false;
  const stamps = new Set();
  const pageErrors = [];
  const frostKeys = new Set();
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("response", (res) => {
    try {
      const url = res.url();
      if (!url.startsWith(baseURL)) return;
      const stamp = res.headers()["x-pm-tu-build"];
      if (stamp) stamps.add(stamp);
      const ct = res.headers()["content-type"] || "";
      const cc = res.headers()["cache-control"] || "";
      if (
        (ct.includes("text/html") || ct.includes("text/x-component")) &&
        cc &&
        !/no-store/.test(cc)
      ) {
        anyStale = true;
        results.push({ type: "cache", url, cc, stale: true });
      }
    } catch {
      /* ignore */
    }
  });

  async function chromeCheck(name, href) {
    const markers = [];
    const asideCount = await page.locator("aside.pm-sidebar").count();
    const visibleAsides = await page.locator("aside.pm-sidebar:visible").count();
    const hasSidebar =
      (await page.locator("nav[aria-label='Main'] a").count()) > 0;
    const hasFrost = asideCount > 0;
    const hasTopBar = (await page.locator("header").count()) > 0;
    const scaleSide =
      (await page
        .locator('nav[aria-label="Main"] a[href="/settings/scale"]')
        .count()) > 0 ||
      (await page
        .locator('nav[aria-label="Main"] a[href="/settings/extend"]')
        .count()) > 0;
    if (!hasSidebar) markers.push("missing-sidebar");
    if (!hasFrost) markers.push("missing-frosted-sidebar");
    if (visibleAsides !== 1) markers.push(`aside-visible:${visibleAsides}`);
    if (!hasTopBar) markers.push("missing-topbar");
    if (scaleSide) markers.push("old-scale-extend-sidebar");

    let frostStyle = null;
    if (hasFrost) {
      frostStyle = await page.locator("aside.pm-sidebar").first().evaluate((el) => {
        const s = getComputedStyle(el);
        const root = getComputedStyle(document.documentElement);
        return {
          backdropFilter: s.backdropFilter || s.webkitBackdropFilter,
          backgroundColor: s.backgroundColor,
          backgroundImage: s.backgroundImage,
          sidebarToken: root.getPropertyValue("--sidebar").trim(),
          boxShadow: s.boxShadow,
          borderRadius: s.borderRadius,
          primary: root.getPropertyValue("--primary").trim(),
          sidebarPrimary: root.getPropertyValue("--sidebar-primary").trim(),
        };
      });
      frostKeys.add(FROST_KEY(frostStyle));
      if (!/blur\(20px\)/.test(frostStyle.backdropFilter || "")) {
        markers.push("no-backdrop-blur-20");
      }
      const tipOk = tipFrostVisible(frostStyle);
      frostStyle.tipFrost = tipOk;
      frostStyle.heavyWash = heavyTealWash(frostStyle);
      // Tip feel: translucent frost + green accents — not opaque white, not heavy teal wash
      if (!tipOk) {
        markers.push("tip-frost-not-visible");
      }
      if (frostStyle.heavyWash) {
        markers.push("heavy-teal-wash");
      }
      if (frostStyle.primary !== "#0f766e") {
        markers.push(`bad-primary:${frostStyle.primary}`);
      }
      if (frostStyle.sidebarPrimary !== "#0f766e") {
        markers.push(`bad-sidebar-primary:${frostStyle.sidebarPrimary}`);
      }
    }
    if (markers.length) anyStale = true;
    return {
      name,
      href,
      markers,
      frostStyle,
      asideCount,
      visibleAsides,
      hasSidebar,
      hasFrost,
    };
  }

  await page.goto(`${baseURL}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 30000,
    }),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  await page.waitForLoadState("networkidle");

  let profileOk = false;
  try {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: /Theme/i }).waitFor({
      timeout: 5000,
    });
    await page.getByRole("menuitem", { name: /Change password/i }).waitFor({
      timeout: 5000,
    });
    await page.getByRole("menuitem", { name: /Log out/i }).waitFor({
      timeout: 5000,
    });
    profileOk = true;
    await page.screenshot({
      path: join(shotDir, "00-profile-menu.png"),
      timeout: 5000,
    });
    await page.keyboard.press("Escape");
  } catch (e) {
    anyStale = true;
    results.push({ type: "profile", error: String(e) });
  }

  let i = 0;
  for (const href of SIDEBAR) {
    const nav = page.locator(`nav[aria-label="Main"] a[href="${href}"]`);
    await nav.first().click();
    await page.waitForURL(
      (u) => {
        const p = u.pathname;
        if (href === "/") return p === "/";
        return p === href || p.startsWith(`${href}/`);
      },
      { timeout: 45000 }
    );
    await page.waitForTimeout(200);
    const r = await chromeCheck(href === "/" ? "portfolio" : href.slice(1), href);
    const file = `${String(++i).padStart(2, "0")}-${r.name}.png`;
    try {
      await page.screenshot({ path: join(shotDir, file), timeout: 5000 });
      r.shot = file;
    } catch (e) {
      results.push({ type: "screenshot", name: r.name, error: String(e) });
    }
    results.push(r);
  }

  // Project detail — same AppShell aside
  await page.locator('nav[aria-label="Main"] a[href="/projects"]').click();
  await page.waitForURL(/\/projects/);
  await page.waitForTimeout(200);
  const projectLink = page
    .locator('main a[href^="/projects/00000000"]')
    .first();
  const first = page
    .locator('main a[href^="/projects/"]')
    .filter({ hasNotText: /new/i })
    .first();
  const target = (await projectLink.count()) > 0 ? projectLink : first;
  let projectTabs = null;
  if (await target.count()) {
    await target.click();
    await page.waitForURL(/\/projects\/[^/]+/);
    await page.waitForTimeout(250);
    await page
      .locator('nav[aria-label="Project"]')
      .first()
      .waitFor({ state: "attached", timeout: 15000 })
      .catch(() => {});
    projectTabs = await page
      .locator('nav[aria-label="Project"] a')
      .allTextContents();
    const overview = await chromeCheck("project-detail", page.url());
    await page.screenshot({
      path: join(shotDir, `${String(++i).padStart(2, "0")}-project-detail.png`),
      timeout: 5000,
    });
    results.push({ ...overview, projectTabs });
  }

  if (frostKeys.size > 1) {
    anyStale = true;
    results.push({ type: "frost-mismatch", keys: [...frostKeys] });
  }
  if (expectedStamp && [...stamps].some((s) => s && s !== expectedStamp)) {
    anyStale = true;
  }
  if (stamps.size > 1) anyStale = true;
  if (!profileOk) anyStale = true;
  if (pageErrors.length) anyStale = true;

  const summary = {
    anyStale,
    profileOk,
    identicalFrost: frostKeys.size === 1,
    frostKeys: [...frostKeys],
    projectTabs,
    expectedStamp,
    stamps: [...stamps],
    pageErrors,
    results,
    at: new Date().toISOString(),
  };
  writeFileSync(
    join(shotDir, "soft-nav-summary.json"),
    JSON.stringify(summary, null, 2)
  );
  console.log(JSON.stringify(summary, null, 2));
  await browser.close();
  process.exit(anyStale ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
