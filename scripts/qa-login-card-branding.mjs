/** Capture login-card-branding.png — org name, square grey-dark card, version. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT =
  process.env.LOGIN_CARD_SHOT ??
  path.join(STORE, "media/login-card-branding.png");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

const result = { ok: false, out: OUT, health: null, card: null };

try {
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 30000 });
  const card = page.getByTestId("login-card");
  await card.waitFor({ timeout: 15000 });

  result.card = await card.evaluate((el) => {
    const brand = el.querySelector("[data-testid='login-brand']");
    const ver = el.querySelector("[data-testid='login-version']");
    const pageEl = el.closest(".pm-auth-page");
    const cs = getComputedStyle(el);
    const verCs = ver ? getComputedStyle(ver) : null;
    const pageCs = pageEl ? getComputedStyle(pageEl) : null;
    const cardBox = el.getBoundingClientRect();
    const verBox = ver?.getBoundingClientRect();
    return {
      brand: brand?.textContent?.trim() ?? null,
      version: ver?.textContent?.trim() ?? null,
      borderRadius: cs.borderRadius,
      background: cs.backgroundColor,
      pageBackground: pageCs?.backgroundColor ?? null,
      versionTopRight:
        verBox && cardBox
          ? verBox.top >= cardBox.top - 1 &&
            cardBox.right - verBox.right <= 24 &&
            verBox.top - cardBox.top <= 24
          : false,
      versionMuted: verCs?.color ?? null,
      versionFontSize: verCs?.fontSize ?? null,
    };
  });

  await page.screenshot({ path: OUT, fullPage: false });

  const square =
    /^0px( 0px){0,3}$/.test(result.card.borderRadius ?? "") ||
    result.card.borderRadius === "0px";
  const brand = result.card.brand ?? "";
  const ver = result.card.version ?? "";
  const bg = result.card.background ?? "";
  const pageBg = result.card.pageBackground ?? "";

  if (brand === "PM-TU") throw new Error("login still shows default PM-TU");
  if (!brand) throw new Error("missing login brand");
  if (!/^v\d+\.\d+\.\d+/.test(ver)) throw new Error(`bad version: ${ver}`);
  if (!square) throw new Error(`rounded card: ${result.card.borderRadius}`);
  if (!result.card.versionTopRight) throw new Error("version not top-right of card");
  if (!/rgba?\(24,\s*24,\s*27/.test(bg) && bg !== "rgb(24, 24, 27)") {
    throw new Error(`card not grey-dark: ${bg}`);
  }
  if (!/rgba?\(9,\s*9,\s*11/.test(pageBg) && pageBg !== "rgb(9, 9, 11)") {
    throw new Error(`page not grey-dark: ${pageBg}`);
  }
  if (!/rgba?\(/i.test(result.card.versionMuted ?? "")) {
    throw new Error(`version not muted: ${result.card.versionMuted}`);
  }

  result.ok = true;
} finally {
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
