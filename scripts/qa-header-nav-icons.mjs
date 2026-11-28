/** Verify page headers reuse the left-nav icon + capture header-nav-icons.png. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.HEADER_NAV_ICONS_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/header-nav-icons.png"
  );

const PAGES = [
  { path: "/", expectTitle: "Portfolio" },
  { path: "/projects", expectTitle: "Projects" },
  { path: "/my-work", expectTitle: "My work" },
  { path: "/procurement", expectTitle: "Procurement" },
  { path: "/directory", expectTitle: "Directory" },
  { path: "/settings", expectTitle: "Settings" },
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

function inspectHeader() {
  const round1 = (n) => Math.round(n * 10) / 10;
  const name = document.querySelector("[data-slot='page-header-name']");
  const icon = document.querySelector("[data-slot='page-header-icon']");
  const h1 = name?.closest("h1");
  const navIcon = document.querySelector(
    ".pm-sidebar-link[data-active='true'] .pm-sidebar-link__icon"
  );
  const h1Cs = h1 ? getComputedStyle(h1) : null;
  const nameCs = name ? getComputedStyle(name) : null;
  const iconRect = icon?.getBoundingClientRect();
  const nameRect = name?.getBoundingClientRect();
  const lucideName = (el) =>
    [...(el?.classList ?? [])].find((c) => c.startsWith("lucide-") && c !== "lucide") ??
    null;
  const headerLucide = lucideName(icon);
  const navLucide = lucideName(navIcon);
  const fontPx = h1Cs ? parseFloat(h1Cs.fontSize) : NaN;
  return {
    path: location.pathname,
    title: name?.textContent?.trim() ?? null,
    hasIcon: Boolean(icon),
    iconBeforeTitle: Boolean(
      iconRect && nameRect && iconRect.right <= nameRect.left + 1
    ),
    gap: iconRect && nameRect ? round1(nameRect.left - iconRect.right) : null,
    iconW: iconRect ? round1(iconRect.width) : null,
    iconH: iconRect ? round1(iconRect.height) : null,
    fontSize: h1Cs?.fontSize ?? null,
    fontFamily: nameCs?.fontFamily ?? h1Cs?.fontFamily ?? null,
    fontWeight: nameCs?.fontWeight ?? h1Cs?.fontWeight ?? null,
    matchesFontSize:
      iconRect && Number.isFinite(fontPx)
        ? Math.abs(iconRect.width - fontPx) < 1.5 &&
          Math.abs(iconRect.height - fontPx) < 1.5
        : false,
    pathMatch: Boolean(headerLucide) && headerLucide === navLucide,
    headerLucide,
    navLucide,
    sidebarRadius: (() => {
      const aside = document.querySelector("aside.pm-sidebar");
      return aside ? getComputedStyle(aside).borderRadius : null;
    })(),
  };
}

function stitchGrid(paths, outPath, cols) {
  const py = `
from PIL import Image
paths = ${JSON.stringify(paths)}
cols = ${cols}
imgs = [Image.open(p).convert("RGB") for p in paths]
w = max(i.width for i in imgs)
h = max(i.height for i in imgs)
rows = (len(imgs) + cols - 1) // cols
gap = 12
canvas = Image.new(
    "RGB",
    (cols * w + (cols - 1) * gap, rows * h + (rows - 1) * gap),
    (24, 24, 27),
)
for i, im in enumerate(imgs):
    r, c = divmod(i, cols)
    canvas.paste(im, (c * (w + gap), r * (h + gap)))
canvas.save(${JSON.stringify(outPath)})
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
const result = { ok: false, out: OUT, pages: {}, project: null };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  const clips = [];
  const tmpDir = path.join(path.dirname(OUT), "header-nav-icons-clips");
  fs.mkdirSync(tmpDir, { recursive: true });

  const gaps = [];
  const sizes = [];

  for (const spec of PAGES) {
    await page.goto(`${BASE}${spec.path}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
    });
    await page.locator("[data-slot='page-header-icon']").waitFor({
      timeout: 15000,
    });
    const info = await page.evaluate(inspectHeader);
    result.pages[spec.path] = info;

    if (info.title !== spec.expectTitle) {
      throw new Error(
        `${spec.path} title ${JSON.stringify(info.title)} != ${spec.expectTitle}`
      );
    }
    if (!info.hasIcon) throw new Error(`${spec.path} missing header icon`);
    if (!info.iconBeforeTitle) {
      throw new Error(`${spec.path} icon not immediately before title`);
    }
    if (!info.pathMatch) {
      throw new Error(`${spec.path} header icon SVG != active nav icon`);
    }
    if (!info.matchesFontSize) {
      throw new Error(
        `${spec.path} icon ${info.iconW}x${info.iconH} != font ${info.fontSize}`
      );
    }
    if (info.gap == null || info.gap < 8 || info.gap > 16) {
      throw new Error(`${spec.path} gap out of range: ${info.gap}`);
    }
    const square = /^0px( 0px){0,3}$/.test(info.sidebarRadius || "");
    if (!square) {
      throw new Error(`${spec.path} sidebar not square: ${info.sidebarRadius}`);
    }
    gaps.push(info.gap);
    sizes.push(info.iconW);

    const clipPath = path.join(
      tmpDir,
      `${spec.path.replace(/\W+/g, "_") || "home"}.png`
    );
    await page.screenshot({
      path: clipPath,
      fullPage: false,
      clip: { x: 0, y: 0, width: 1440, height: 220 },
    });
    clips.push(clipPath);
  }

  const gapSpread = Math.max(...gaps) - Math.min(...gaps);
  const sizeSpread = Math.max(...sizes) - Math.min(...sizes);
  result.gapSpread = gapSpread;
  result.sizeSpread = sizeSpread;
  if (gapSpread > 1) throw new Error(`inconsistent header gaps: ${gaps}`);
  if (sizeSpread > 1) throw new Error(`inconsistent header icon sizes: ${sizes}`);

  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const projectHref = await page.evaluate(() => {
    const a = document.querySelector('a[href^="/projects/"]');
    return a?.getAttribute("href") ?? null;
  });
  if (projectHref && !projectHref.endsWith("/new")) {
    await page.goto(`${BASE}${projectHref}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.locator("[data-slot='project-workspace-header']").waitFor({
      timeout: 15000,
    });
    result.project = await page.evaluate(() => {
      const header = document.querySelector(
        "[data-slot='project-workspace-header']"
      );
      const h1s = [...document.querySelectorAll("h1")].map((el) => ({
        text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
        fontSize: getComputedStyle(el).fontSize,
      }));
      return {
        path: location.pathname,
        headerText: (header?.textContent ?? "").replace(/\s+/g, " ").trim(),
        section:
          document
            .querySelector("[data-slot='project-section']")
            ?.textContent?.trim() ?? null,
        h1Count: h1s.length,
        h1s,
        giantTitle: h1s.some((h) => parseFloat(h.fontSize) >= 28),
      };
    });
    if (result.project.h1Count !== 1) {
      throw new Error(
        `project workspace expected 1 h1, got ${result.project.h1Count}`
      );
    }
    if (result.project.giantTitle) {
      throw new Error("project workspace still has a shouty h1");
    }
  }

  stitchGrid(clips, OUT, 2);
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
