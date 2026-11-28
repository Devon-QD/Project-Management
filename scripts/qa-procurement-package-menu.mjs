/**
 * Capture procurement-package-menu.png — ⋮ overflow (Basic, Advanced, Delete)
 * on the selected package card. Uses a live package; does not create or delete.
 * Login: d3serv@outlook.com / Password1 (MFA off).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-package-menu.png"
);
const OUT = process.env.PKG_MENU_SHOT ?? STORE_MEDIA;

async function unlockD3serv() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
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
    (u) =>
      u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    throw new Error(`expected skip MFA, landed ${page.url()}`);
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

function assertSquare(name, radius) {
  const square = /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
  if (!square) throw new Error(`${name} radius ${radius} is not square`);
}

function isRedText(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.45 && c0 > c1 && c0 > c2;
}

function isReddish(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.45 && c1 / scale < 0.4 && c2 / scale < 0.4;
}

async function closePackageMenu(page) {
  const content = page.getByTestId("package-card-menu-content");
  if (await content.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await content.waitFor({ state: "hidden", timeout: 5000 });
  }
}

async function openPackageMenu(page) {
  const content = page.getByTestId("package-card-menu-content");
  const item = page.getByTestId("package-view-basic");
  if (await item.isVisible().catch(() => false)) return;
  await closePackageMenu(page);
  await page.getByTestId("package-card-menu").click();
  await content.waitFor({ state: "visible", timeout: 5000 });
  await item.waitFor({ state: "visible", timeout: 5000 });
}

async function selectPackageView(page, mode) {
  await openPackageMenu(page);
  await page.getByTestId(`package-view-${mode}`).click();
  await page
    .getByTestId("package-card-menu-content")
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => {});
  await page.waitForFunction(
    (expected) =>
      document
        .querySelector('[data-testid="package-tracker"]')
        ?.getAttribute("data-view") === expected,
    mode,
    { timeout: 8000 }
  );
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await page.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
  document.documentElement.classList.add("dark");
  document.documentElement.classList.remove("light");
});

const result = {
  ok: false,
  out: OUT,
  url: `${BASE}/projects/${DEMO_PROJECT}/procurement`,
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  result.unlock = await unlockD3serv();
  await loginAdmin(page);
  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("procurement-kpis").waitFor({ timeout: 20000 });
  await page.evaluate(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });

  const tracker = page.getByTestId("package-tracker");
  await tracker.waitFor({ timeout: 15000 });
  result.packageTitle = (
    (await tracker.locator("h3").first().innerText()) ?? ""
  ).trim();
  if (!result.packageTitle) throw new Error("selected package has no title");

  const header = tracker.locator("div").first();
  result.inlineBasic = await header.getByRole("button", { name: /^Basic$/ }).count();
  result.inlineAdvanced = await header
    .getByRole("button", { name: /^Advanced$/ })
    .count();
  result.inlineDelete = await header
    .getByRole("button", { name: /^Delete$/ })
    .count();
  if (result.inlineBasic !== 0 || result.inlineAdvanced !== 0) {
    throw new Error(
      `inline view buttons still present (Basic ${result.inlineBasic}, Advanced ${result.inlineAdvanced})`
    );
  }
  if (result.inlineDelete !== 0) {
    throw new Error("inline Delete button still present");
  }

  result.menuCount = await page.getByTestId("package-card-menu").count();
  if (result.menuCount !== 1) {
    throw new Error(`expected one ⋮, got ${result.menuCount}`);
  }

  await openPackageMenu(page);
  const content = page.getByTestId("package-card-menu-content");
  await content.waitFor({ timeout: 5000 });
  assertSquare(
    "overflow menu",
    await content.evaluate((el) => getComputedStyle(el).borderRadius)
  );
  result.radii = {
    menu: await content.evaluate((el) => getComputedStyle(el).borderRadius),
  };

  result.menuLabels = (
    await Promise.all(
      ["package-view-basic", "package-view-advanced", "delete-package"].map(
        async (id) => (await page.getByTestId(id).innerText()).trim()
      )
    )
  );
  if (
    result.menuLabels[0] !== "Basic" ||
    result.menuLabels[1] !== "Advanced" ||
    result.menuLabels[2] !== "Delete"
  ) {
    throw new Error(`menu items: ${JSON.stringify(result.menuLabels)}`);
  }

  const delColor = await page
    .getByTestId("delete-package")
    .evaluate((el) => getComputedStyle(el).color);
  if (!isRedText(delColor)) {
    throw new Error(`Delete menu item is not red: ${delColor}`);
  }
  result.deleteItemColor = delColor;

  await tracker.scrollIntoViewIfNeeded();
  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(
      `screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`
    );
  }

  await selectPackageView(page, "advanced");
  await page.getByTestId("step-start-a_prf").waitFor({ timeout: 8000 });
  result.advancedView = await tracker.getAttribute("data-view");
  result.advancedDateInputs = await page
    .locator('[data-testid^="step-start-"]')
    .count();
  if (result.advancedView !== "advanced") {
    throw new Error(`expected Advanced, got ${result.advancedView}`);
  }
  if (result.advancedDateInputs < 1) {
    throw new Error("Advanced did not show date fields");
  }

  await selectPackageView(page, "basic");
  await page
    .getByTestId("step-start-a_prf")
    .waitFor({ state: "hidden", timeout: 8000 })
    .catch(() => {});
  result.basicView = await tracker.getAttribute("data-view");
  result.basicDateInputs = await page
    .locator('[data-testid^="step-start-"]')
    .count();
  if (result.basicView !== "basic") {
    throw new Error(`expected Basic, got ${result.basicView}`);
  }
  if (result.basicDateInputs !== 0) {
    throw new Error(`Basic still shows date fields: ${result.basicDateInputs}`);
  }

  await openPackageMenu(page);
  await page.getByTestId("delete-package").click({ force: true });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Delete package?" }).waitFor({
    timeout: 8000,
  });
  const confirmBtn = dialog.getByRole("button", { name: "Delete package" });
  await confirmBtn.waitFor({ timeout: 5000 });
  const confirmColor = await confirmBtn.evaluate(
    (el) => getComputedStyle(el).backgroundColor
  );
  if (!isReddish(confirmColor)) {
    throw new Error(`confirm is not red: ${confirmColor}`);
  }
  result.confirmColor = confirmColor;
  assertSquare(
    "confirm button",
    await confirmBtn.evaluate((el) => getComputedStyle(el).borderRadius)
  );

  const titleBefore = result.packageTitle;
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 8000 });
  result.cancelled = true;
  result.titleAfterCancel = (
    (await tracker.locator("h3").first().innerText()) ?? ""
  ).trim();
  if (result.titleAfterCancel !== titleBefore) {
    throw new Error(
      `cancel changed package: ${titleBefore} → ${result.titleAfterCancel}`
    );
  }

  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json();

  result.ok = true;
} catch (e) {
  result.error = String(e?.stack ?? e);
  try {
    const failOut = OUT.replace(/\.png$/, "-error.png");
    await page.screenshot({ path: failOut, fullPage: true });
    result.failShot = failOut;
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
