/** Capture projects-row-progress.png — % complete ProgressFill on /projects rows. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/projects-row-progress.png"
);
const OUT = process.env.PROJECTS_ROW_PROGRESS_SHOT ?? STORE_MEDIA;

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
  rows: [],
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
  const htmlClass = await page.locator("html").getAttribute("class");
  if (!/\bdark\b/.test(htmlClass ?? "")) {
    throw new Error(`expected dark theme, html class=${htmlClass}`);
  }
  result.theme = htmlClass;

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
  assertSquare("projects row", rowRadius);

  const cursor = await first.evaluate((el) => getComputedStyle(el).cursor);
  if (cursor !== "pointer") {
    throw new Error(`row cursor ${cursor} is not pointer`);
  }
  result.cursor = cursor;

  const header = page.getByRole("columnheader", { name: "% Complete" });
  if ((await header.count()) !== 1) {
    throw new Error("missing % Complete column header");
  }

  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    const fill = row.getByTestId("projects-row-progress");
    if ((await fill.count()) !== 1) {
      throw new Error(`row ${i} missing ProgressFill`);
    }
    const bar = fill.getByRole("progressbar");
    await bar.waitFor({ timeout: 5000 });
    const pct = Number(await bar.getAttribute("aria-valuenow"));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new Error(`row ${i} invalid pct ${pct}`);
    }
    const label = fill.locator("span").filter({ hasText: /%$/ }).first();
    const labelText = (await label.textContent())?.trim() ?? "";
    if (labelText !== `${Math.round(pct)}%`) {
      throw new Error(`row ${i} label ${labelText} != ${Math.round(pct)}%`);
    }
    const weight = await label.evaluate((el) => getComputedStyle(el).fontWeight);
    if (Number(weight) < 700) {
      throw new Error(`row ${i} % label weight ${weight} is not bold`);
    }
    const trackRadius = await bar.evaluate((el) => getComputedStyle(el).borderRadius);
    assertSquare(`row ${i} progress track`, trackRadius);
    const fillBar = bar.locator("div").first();
    const fillRadius = await fillBar.evaluate((el) => getComputedStyle(el).borderRadius);
    assertSquare(`row ${i} progress fill`, fillRadius);
    const cell = row.getByTestId("projects-row-progress-cell");
    const cellPad = await cell.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        paddingLeft: s.paddingLeft,
        paddingRight: s.paddingRight,
        paddingTop: s.paddingTop,
        paddingBottom: s.paddingBottom,
      };
    });
    const pl = parseFloat(cellPad.paddingLeft);
    const pr = parseFloat(cellPad.paddingRight);
    if (pl < 16 || pr < 16) {
      throw new Error(`row ${i} progress cell padding too tight ${JSON.stringify(cellPad)}`);
    }
    result.rows.push({
      i,
      pct,
      labelText,
      weight,
      trackRadius,
      fillRadius,
      cellPad,
    });
  }

  const shot = first.getByTestId("projects-row-progress");
  await shot.scrollIntoViewIfNeeded();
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
  if (afterDelete !== "/projects") {
    throw new Error(`Delete left /projects: ${page.url()}`);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 8000 });
  result.deleteStay = { url: page.url(), stayedOnList: true };

  await first.getByTestId("projects-row-progress").click();
  await page.waitForURL((u) => u.pathname.includes(`/projects/${projectId}`), {
    timeout: 15000,
  });
  result.progressClick = { projectId, url: page.url() };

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
