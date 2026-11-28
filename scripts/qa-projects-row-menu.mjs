/** Capture projects-row-menu.png — ⋮ overflow (Settings + Delete), bulk select stays. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/projects-row-menu.png"
);
const OUT = process.env.PROJECTS_ROW_MENU_SHOT ?? STORE_MEDIA;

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

function isReddish(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.45 && c1 / scale < 0.4 && c2 / scale < 0.4;
}

function isRedText(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.45 && c0 > c1 && c0 > c2;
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
  url: `${BASE}/projects`,
  radii: {},
};

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  result.unlock = await unlockD3serv();
  await loginAdmin(page);
  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("heading", { name: "Projects" }).waitFor();
  await page.evaluate(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });

  const rowSel = '[data-testid="projects-list-row"]';
  const rows = page.locator(rowSel);
  const count = await rows.count();
  result.rowCount = count;
  if (count < 1) throw new Error("projects list is empty");

  const first = rows.first();
  const projectId = await first.getAttribute("data-project-id");
  if (!projectId) throw new Error("row missing data-project-id");

  const inlineDelete = first.getByTestId("delete-project");
  result.inlineDeleteCount = await inlineDelete.count();
  if (result.inlineDeleteCount !== 0) {
    throw new Error("per-row Delete button still present");
  }
  const inlineDeleteRole = first.getByRole("button", { name: /^Delete$/ });
  if ((await inlineDeleteRole.count()) !== 0) {
    throw new Error("per-row Delete role still visible");
  }

  const menus = page.getByTestId("projects-row-menu");
  result.menuCount = await menus.count();
  if (result.menuCount !== count) {
    throw new Error(
      `overflow on ${result.menuCount} of ${count} rows`
    );
  }

  await first.getByTestId("projects-row-menu").click();
  if (new URL(page.url()).pathname !== "/projects") {
    throw new Error(`overflow navigated away: ${page.url()}`);
  }
  result.menuStay = true;

  const content = page.getByTestId("projects-row-menu-content");
  await content.waitFor({ timeout: 5000 });
  assertSquare(
    "overflow menu",
    await content.evaluate((el) => getComputedStyle(el).borderRadius)
  );
  result.radii.menu = await content.evaluate(
    (el) => getComputedStyle(el).borderRadius
  );

  const settings = page.getByTestId("projects-row-settings");
  await settings.waitFor({ timeout: 5000 });
  const settingsHref = await settings.evaluate((el) => {
    const node = el.closest("a") ?? (el.tagName === "A" ? el : null);
    return node ? node.getAttribute("href") : el.getAttribute("href");
  });
  result.settingsHref = settingsHref;
  result.settingsTag = await settings.evaluate((el) => el.tagName);
  if (settingsHref !== `/projects/${projectId}/settings`) {
    throw new Error(`Settings href ${settingsHref} != /projects/${projectId}/settings`);
  }

  const delItem = page.getByTestId("projects-row-delete");
  await delItem.waitFor({ timeout: 5000 });
  const delColor = await delItem.evaluate((el) => getComputedStyle(el).color);
  if (!isRedText(delColor)) {
    throw new Error(`Delete menu item is not red: ${delColor}`);
  }
  result.deleteItemColor = delColor;

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(
      `screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`
    );
  }

  await delItem.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Delete project?" }).waitFor({
    timeout: 8000,
  });
  if (new URL(page.url()).pathname !== "/projects") {
    throw new Error(`Delete left /projects: ${page.url()}`);
  }

  const confirmBtn = dialog.getByRole("button", { name: "Delete project" });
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

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 8000 });
  result.cancelled = true;
  result.rowsAfterCancel = await rows.count();
  if (result.rowsAfterCancel !== count) {
    throw new Error(`cancel deleted rows: ${count} → ${result.rowsAfterCancel}`);
  }

  await first.getByTestId("projects-row-menu").click();
  await page.getByTestId("projects-row-settings").click();
  await page.waitForURL(
    (u) => u.pathname === `/projects/${projectId}/settings`,
    { timeout: 15000 }
  );
  result.settingsNav = page.url();

  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("heading", { name: "Projects" }).waitFor();

  const checkboxes = page.getByTestId("projects-row-checkbox");
  const boxCount = await checkboxes.count();
  result.checkboxCount = boxCount;
  if (boxCount < 1) throw new Error("bulk select checkboxes missing");
  await checkboxes.first().check();
  if (new URL(page.url()).pathname !== "/projects") {
    throw new Error(`checkbox navigated away: ${page.url()}`);
  }
  const bar = page.getByTestId("projects-bulk-bar");
  await bar.waitFor({ timeout: 5000 });
  result.bulkBarText = ((await bar.textContent()) ?? "").trim();
  if (!/1 selected/.test(result.bulkBarText)) {
    throw new Error(`bulk bar: ${result.bulkBarText}`);
  }
  result.bulkSelect = true;

  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json();

  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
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
