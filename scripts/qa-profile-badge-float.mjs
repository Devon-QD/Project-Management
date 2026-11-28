/** Capture profile-badge-float.png — square floating badge, hover shadow. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.PROFILE_BADGE_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/profile-badge-float.png"
  );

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

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = { ok: false, out: OUT, styles: null };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  const badge = page.getByTestId("profile-badge");
  await badge.waitFor({ timeout: 15000 });
  /* Resting shot: extra depth + icon frost (hover would hide the transparency). */
  await page.mouse.move(20, 80);
  await page.waitForTimeout(200);

  result.styles = await badge.evaluate((el) => {
    const cs = getComputedStyle(el);
    const avatar = el.querySelector("[data-slot='role-avatar']");
    const av = avatar ? getComputedStyle(avatar) : null;
    return {
      borderRadius: cs.borderRadius,
      boxShadow: cs.boxShadow,
      transform: cs.transform,
      avatarBorderRadius: av?.borderRadius ?? null,
      avatarOpacity: av?.opacity ?? null,
    };
  });

  const radius = result.styles.borderRadius;
  const square = /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
  const avatarSquare =
    !result.styles.avatarBorderRadius ||
    /^0px( 0px){0,3}$/.test(result.styles.avatarBorderRadius);
  const hasShadow =
    Boolean(result.styles.boxShadow) &&
    result.styles.boxShadow !== "none";
  if (!square) throw new Error(`badge not square: ${radius}`);
  if (!avatarSquare) {
    throw new Error(`avatar not square: ${result.styles.avatarBorderRadius}`);
  }
  if (!hasShadow) throw new Error("badge missing box-shadow");
  const opacity = Number(result.styles.avatarOpacity);
  if (!(opacity > 0 && opacity < 1)) {
    throw new Error(`avatar not translucent: ${result.styles.avatarOpacity}`);
  }

  await page.screenshot({
    path: OUT,
    fullPage: false,
    clip: { x: 1440 - 280, y: 0, width: 280, height: 140 },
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
process.exit(result.ok ? 0 : 1);
