/** Capture button-float.png — New project vs other primary (Save). */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.BUTTON_FLOAT_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/button-float.png"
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

async function stylesOf(locator) {
  return locator.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      tag: el.tagName,
      className: typeof el.className === "string" ? el.className : "",
      borderRadius: cs.borderRadius,
      boxShadow: cs.boxShadow,
      backgroundColor: cs.backgroundColor,
      backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter,
    };
  });
}

async function clipAround(page, locator, outPath, pad = 56) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no box for ${outPath}`);
  const clip = {
    x: Math.max(0, Math.floor(box.x - pad)),
    y: Math.max(0, Math.floor(box.y - pad)),
    width: Math.min(640, Math.ceil(box.width + pad * 2)),
    height: Math.min(220, Math.ceil(box.height + pad * 2)),
  };
  await page.screenshot({ path: outPath, fullPage: false, clip });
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

function assertPrimaryFloat(name, styles) {
  const square =
    /^0px( 0px){0,3}$/.test(styles.borderRadius) || styles.borderRadius === "0px";
  if (!square) throw new Error(`${name} not square: ${styles.borderRadius}`);
  if (!styles.className.includes("pm-btn")) {
    throw new Error(`${name} missing pm-btn: ${styles.className}`);
  }
  const shadow = styles.boxShadow || "";
  if (!/28px 52px|12px 46px/.test(shadow)) {
    throw new Error(`${name} shadow is not sidebar-depth: ${shadow}`);
  }
  const blur = styles.backdropFilter || "";
  if (!/blur\(20px\)/.test(blur)) {
    throw new Error(`${name} missing frost blur: ${blur}`);
  }
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = { ok: false, out: OUT, newProject: null, save: null, sidebar: null };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle", timeout: 45000 });
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    localStorage.setItem("theme", "light");
  });
  await page.waitForTimeout(200);
  const newProject = page.getByRole("link", { name: "New project" });
  await newProject.waitFor({ timeout: 15000 });
  result.newProject = await stylesOf(newProject);
  assertPrimaryFloat("New project", result.newProject);
  result.sidebar = await page.locator("aside.pm-sidebar").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { borderRadius: cs.borderRadius, boxShadow: cs.boxShadow, width: cs.width };
  });
  if (!/28px 52px/.test(result.sidebar.boxShadow)) {
    throw new Error(`sidebar shadow changed: ${result.sidebar.boxShadow}`);
  }

  const leftClip = path.join(path.dirname(OUT), "button-float-new-project.png");
  await clipAround(page, newProject, leftClip);

  await page.goto(`${BASE}/settings/organization`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const save = page.getByRole("button", { name: /save organization settings/i });
  await save.waitFor({ timeout: 15000 });
  result.save = await stylesOf(save);
  assertPrimaryFloat("Save", result.save);

  const rightClip = path.join(path.dirname(OUT), "button-float-save.png");
  await clipAround(page, save, rightClip);
  stitchPngs(leftClip, rightClip, OUT);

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
