/** Capture sidebar-float.png — light + dark frosted float, square edges. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.SIDEBAR_FLOAT_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/sidebar-float.png"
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

async function sidebarStyles(page) {
  return page.locator("aside.pm-sidebar").evaluate((el) => {
    const cs = getComputedStyle(el);
    const dock = el.closest(".pm-sidebar-dock");
    const dockCs = dock ? getComputedStyle(dock) : null;
    return {
      width: cs.width,
      borderRadius: cs.borderRadius,
      boxShadow: cs.boxShadow,
      backgroundImage: cs.backgroundImage,
      backgroundColor: cs.backgroundColor,
      backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter,
      position: cs.position,
      dockPadding: dockCs?.padding ?? null,
      collapsed: el.classList.contains("pm-sidebar--collapsed"),
    };
  });
}

function stitchPngs(leftPath, rightPath, outPath) {
  const py = `
from PIL import Image
left = Image.open(${JSON.stringify(leftPath)}).convert("RGB")
right = Image.open(${JSON.stringify(rightPath)}).convert("RGB")
h = max(left.height, right.height)
gap = 16
out = Image.new("RGB", (left.width + right.width + gap, h), (244, 244, 245))
out.paste(left, (0, 0))
out.paste(right, (left.width + gap, 0))
out.save(${JSON.stringify(outPath)})
`;
  const r = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(`stitch failed: ${r.stderr || r.stdout || r.status}`);
  }
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = { ok: false, out: OUT, light: null, dark: null };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.locator("aside.pm-sidebar").waitFor({ timeout: 15000 });

  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    localStorage.setItem("theme", "light");
  });
  await page.waitForTimeout(250);

  result.light = await sidebarStyles(page);
  const lightClip = path.join(path.dirname(OUT), "sidebar-float-light.png");
  const darkClip = path.join(path.dirname(OUT), "sidebar-float-dark.png");
  await page.screenshot({
    path: lightClip,
    fullPage: false,
    clip: { x: 0, y: 0, width: 320, height: 900 },
  });

  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });
  await page.waitForTimeout(250);

  result.dark = await sidebarStyles(page);
  await page.screenshot({
    path: darkClip,
    fullPage: false,
    clip: { x: 0, y: 0, width: 320, height: 900 },
  });

  const square = (r) => /^0px( 0px){0,3}$/.test(r) || r === "0px";
  const hasShadow = (s) => Boolean(s) && s !== "none";
  const translucent = (bg) =>
    /transparent|color-mix|rgba\(|#.{8}/i.test(bg) || bg.includes("0.");

  for (const [name, styles] of [
    ["light", result.light],
    ["dark", result.dark],
  ]) {
    if (!square(styles.borderRadius)) {
      throw new Error(`${name} sidebar not square: ${styles.borderRadius}`);
    }
    if (!hasShadow(styles.boxShadow)) {
      throw new Error(`${name} sidebar missing box-shadow`);
    }
    if (styles.collapsed) {
      throw new Error(`${name} sidebar unexpectedly collapsed`);
    }
    if (styles.width !== "240px") {
      throw new Error(`${name} sidebar width changed: ${styles.width}`);
    }
    if (!translucent(styles.backgroundImage + styles.backgroundColor)) {
      result.translucentWarning = `${name} bg may be opaque: ${styles.backgroundColor}`;
    }
  }

  stitchPngs(lightClip, darkClip, OUT);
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
