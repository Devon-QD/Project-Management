/** Capture projects-row-click.png — whole /projects row opens; ⋮ menu stays put. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/projects-row-click.png"
);
const OUT = process.env.PROJECTS_ROW_CLICK_SHOT ?? STORE_MEDIA;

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

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = {
  ok: false,
  out: OUT,
  url: `${BASE}/projects`,
  rowClick: null,
  deleteStay: null,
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

  const rowSel = '[data-testid="projects-list-row"]';
  const rows = page.locator(rowSel);
  const count = await rows.count();
  result.rowCount = count;
  if (count < 1) throw new Error("projects list is empty");

  const card = page.locator('[data-slot="card"]').first();
  const cardRadius = await card.evaluate((el) => getComputedStyle(el).borderRadius);
  assertSquare("projects card", cardRadius);
  result.radii.card = cardRadius;

  const first = rows.first();
  const rowRadius = await first.evaluate((el) => getComputedStyle(el).borderRadius);
  result.radii.row = rowRadius;

  const cursor = await first.evaluate((el) => getComputedStyle(el).cursor);
  if (cursor !== "pointer") {
    throw new Error(`row cursor ${cursor} is not pointer`);
  }
  result.cursor = cursor;

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }

  const projectId = await first.getAttribute("data-project-id");
  if (!projectId) throw new Error("row missing data-project-id");

  const overflow = first.getByTestId("projects-row-menu");
  const hasOverflow = (await overflow.count()) > 0;
  result.hasOverflow = hasOverflow;
  if (!hasOverflow) throw new Error("row overflow menu missing");
  await overflow.click();
  const deleteItem = page.getByTestId("projects-row-delete");
  await deleteItem.waitFor({ timeout: 8000 });
  result.hasDelete = true;
  await deleteItem.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Delete project?" }).waitFor({
    timeout: 8000,
  });
  const afterDelete = new URL(page.url()).pathname;
  if (afterDelete.includes(`/projects/${projectId}`)) {
    throw new Error(`Delete opened project: ${page.url()}`);
  }
  if (!afterDelete.startsWith("/projects") || afterDelete !== "/projects") {
    throw new Error(`Delete left /projects: ${page.url()}`);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 8000 });
  result.deleteStay = { url: page.url(), stayedOnList: true };

  await first.getByTestId("projects-row-status").click();
  await page.waitForURL((u) => u.pathname.includes(`/projects/${projectId}`), {
    timeout: 15000,
  });
  result.rowClick = { projectId, url: page.url() };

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
