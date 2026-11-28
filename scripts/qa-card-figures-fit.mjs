/** Capture card-figures-fit.png — KPI/stat figures stay inside cards. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/card-figures-fit.png"
);
const OUT = process.env.CARD_FIGURES_SHOT ?? STORE_MEDIA;
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) =>
      u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page
      .getByRole("button", { name: /verify|continue|sign in/i })
      .click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

async function overflowOn(page, selector) {
  return page.evaluate((sel) => {
    const pads = 1.5;
    const nodes = [...document.querySelectorAll(sel)];
    return nodes.map((tile) => {
      const box = tile.getBoundingClientRect();
      const kids = [...tile.querySelectorAll("*")].filter((child) => {
        const cr = child.getBoundingClientRect();
        if (cr.width < 1 && cr.height < 1) return false;
        return (
          cr.right > box.right + pads ||
          cr.left < box.left - pads ||
          cr.bottom > box.bottom + pads
        );
      });
      const label =
        tile.querySelector("p, h3")?.textContent?.replace(/\s+/g, " ").trim() ??
        "";
      const value =
        tile
          .querySelector("[data-slot='kpi-fit-text']")
          ?.innerText?.replace(/\s+/g, " ")
          .trim() ?? "";
      const fit =
        tile.querySelector("[data-fit]")?.getAttribute("data-fit") ?? null;
      return {
        label,
        value,
        fit,
        overflowKids: kids
          .slice(0, 6)
          .map((c) =>
            (c.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48)
          ),
      };
    });
  }, selector);
}

const routes = [
  {
    path: "/procurement/dashboard",
    shot: true,
    wait: "[data-testid='procurement-dashboard-kpis']",
  },
  { path: "/", wait: "[data-slot='kpi-tile']" },
  {
    path: `/projects/${DEMO_PROJECT}/dashboard`,
    wait: "[data-slot='kpi-tile']",
  },
  { path: `/projects/${DEMO_PROJECT}/budget`, wait: "[data-slot='kpi-tile']" },
  { path: `/projects/${DEMO_PROJECT}/cost`, wait: "[data-slot='kpi-tile']" },
  {
    path: `/projects/${DEMO_PROJECT}/procurement`,
    wait: "[data-testid='procurement-kpis']",
  },
];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = {
  ok: false,
  out: OUT,
  routes: [],
  overflow: [],
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  for (const r of routes) {
    await page.goto(`${BASE}${r.path}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.waitForSelector(r.wait, { timeout: 15000 });
    await page.waitForTimeout(250);
    const tiles = await overflowOn(
      page,
      "[data-slot='kpi-tile'], [data-slot='contract-health-tile']"
    );
    const bad = tiles.filter((t) => t.overflowKids && t.overflowKids.length);
    result.routes.push({
      path: r.path,
      tiles: tiles.length,
      overflowing: bad.length,
    });
    if (bad.length) result.overflow.push({ path: r.path, bad });
    if (r.shot) {
      const row = page.locator("[data-testid='procurement-dashboard-kpis']");
      await row.waitFor();
      await row.screenshot({ path: OUT });
    }
  }

  const narrow = await browser.newPage({
    viewport: { width: 1100, height: 800 },
    deviceScaleFactor: 2,
  });
  await loginAdmin(narrow);
  await narrow.goto(`${BASE}/procurement/dashboard`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await narrow.waitForSelector("[data-testid='procurement-dashboard-kpis']", {
    timeout: 15000,
  });
  await narrow.waitForTimeout(250);
  const narrowTiles = await overflowOn(narrow, "[data-slot='kpi-tile']");
  const narrowBad = narrowTiles.filter(
    (t) => t.overflowKids && t.overflowKids.length
  );
  result.routes.push({
    path: "/procurement/dashboard@1100",
    tiles: narrowTiles.length,
    overflowing: narrowBad.length,
  });
  if (narrowBad.length) {
    result.overflow.push({
      path: "/procurement/dashboard@1100",
      bad: narrowBad,
    });
  }
  await narrow.close();

  result.ok = result.overflow.length === 0;
  if (!result.ok) {
    result.error = `overflow on ${result.overflow.map((o) => o.path).join(", ")}`;
  }
} catch (e) {
  result.error = String(e?.message ?? e);
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
