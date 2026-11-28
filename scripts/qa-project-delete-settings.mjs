/** Verify project delete lives on Settings only (confirm, red, square). */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const PROJECT = "00000000-0000-4000-8000-000000000501";
const OUT =
  process.env.PROJECT_DELETE_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/project-delete-settings.png"
  );

function isDestructiveRed(bg) {
  const srgb = bg.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (srgb) {
    const [r, g, b] = srgb.slice(1).map(Number);
    return r > 0.4 && r > g + 0.2 && r > b + 0.2;
  }
  const rgb = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!rgb) return false;
  const [r, g, b] = rgb.slice(1).map(Number);
  return r > 120 && r > g + 30 && r > b + 30;
}

const SUBPAGES = [
  `/projects/${PROJECT}`,
  `/projects/${PROJECT}/dashboard`,
  `/projects/${PROJECT}/tasks`,
  `/projects/${PROJECT}/schedule`,
  `/projects/${PROJECT}/team`,
  `/projects/${PROJECT}/contract`,
  `/projects/${PROJECT}/claims`,
  `/projects/${PROJECT}/payments`,
  `/projects/${PROJECT}/budget`,
  `/projects/${PROJECT}/cost`,
  `/projects/${PROJECT}/procurement`,
  `/projects/${PROJECT}/documents`,
  `/projects/${PROJECT}/field`,
  `/projects/${PROJECT}/control`,
  `/projects/${PROJECT}/reports`,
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

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});

const result = {
  ok: false,
  out: OUT,
  version: null,
  headerCounts: {},
  settings: null,
  confirm: null,
  errors: [],
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  for (const pathName of SUBPAGES) {
    await page.goto(`${BASE}${pathName}`, {
      waitUntil: "networkidle",
      timeout: 45000,
    });
    await page.waitForSelector("[data-slot='page-breadcrumbs']", {
      timeout: 15000,
    });
    const count = await page.getByTestId("delete-project").count();
    result.headerCounts[pathName] = count;
    if (count !== 0) {
      throw new Error(`${pathName} still has delete-project (${count})`);
    }
  }

  await page.goto(`${BASE}/projects/${PROJECT}/settings`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const zone = page.getByTestId("project-danger-zone");
  await zone.waitFor({ timeout: 15000 });
  const trigger = zone.getByTestId("delete-project");
  if ((await trigger.count()) !== 1) {
    throw new Error("settings danger zone missing delete-project");
  }

  const headerDeletes = await page
    .locator("[data-slot='page-breadcrumbs']")
    .locator("xpath=ancestor::div[contains(@class,'border-b')][1]")
    .getByTestId("delete-project")
    .count();
  if (headerDeletes !== 0) {
    throw new Error(`settings workspace header still has delete (${headerDeletes})`);
  }

  result.settings = await trigger.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      text: (el.textContent || "").trim(),
      tag: el.tagName,
      className: typeof el.className === "string" ? el.className : "",
      borderRadius: cs.borderRadius,
      backgroundColor: cs.backgroundColor,
      color: cs.color,
      variant: el.getAttribute("data-variant") || null,
    };
  });
  result.version = await page.evaluate(() => {
    const el = document.querySelector("[data-testid='app-version']");
    return (
      el?.textContent?.trim() ||
      document.body.innerText.match(/v1\.\d+\.\d+[-\d]*/)?.[0] ||
      null
    );
  });

  const styles = result.settings;
  if (!/delete project/i.test(styles.text)) {
    throw new Error(`settings trigger label: ${styles.text}`);
  }
  if (!styles.className.includes("pm-btn")) {
    throw new Error(`settings delete not shared Button: ${styles.className}`);
  }
  const square =
    /^0px( 0px){0,3}$/.test(styles.borderRadius) ||
    styles.borderRadius === "0px";
  if (!square) throw new Error(`settings delete not square: ${styles.borderRadius}`);
  if (!isDestructiveRed(styles.backgroundColor || "")) {
    throw new Error(`settings delete not red: ${styles.backgroundColor}`);
  }

  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 5000 });
  const confirm = dialog.getByRole("button", { name: /^Delete project$/i });
  await confirm.waitFor({ timeout: 5000 });
  result.confirm = {
    opened: true,
    title: (await page.getByRole("heading", { name: /Delete project/i }).textContent())?.trim(),
    confirmClass: await confirm.evaluate((el) =>
      typeof el.className === "string" ? el.className : ""
    ),
  };
  if (!result.confirm.confirmClass.includes("pm-btn")) {
    throw new Error("confirm not shared Button");
  }

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }

  await page.getByRole("button", { name: /^Cancel$/i }).click();
  await confirm.waitFor({ state: "hidden", timeout: 5000 });

  const appShell = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    const profile = document.querySelector("[data-slot='profile-menu'], [data-testid='profile-menu']");
    return {
      hasAside: Boolean(aside),
      asideWidth: aside ? Math.round(aside.getBoundingClientRect().width) : null,
      hasProfile: Boolean(profile),
    };
  });
  result.appShell = appShell;
  if (!appShell.hasAside) throw new Error("AppShell sidebar missing on settings");

  result.ok = true;
} catch (e) {
  result.errors.push(String(e?.stack || e));
  try {
    const failOut = OUT.replace(/\.png$/, "-error.png");
    await page.screenshot({ path: failOut, fullPage: true });
    result.errorShot = failOut;
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
