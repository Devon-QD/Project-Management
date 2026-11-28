/** Capture projects-bulk-delete.png — multi-select + red confirm; row click stays. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/projects-bulk-delete.png"
);
const OUT = process.env.PROJECTS_BULK_DELETE_SHOT ?? STORE_MEDIA;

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

  const card = page.locator('[data-slot="card"]').first();
  assertSquare(
    "projects card",
    await card.evaluate((el) => getComputedStyle(el).borderRadius)
  );
  result.radii.card = await card.evaluate(
    (el) => getComputedStyle(el).borderRadius
  );

  const first = rows.first();
  const cursor = await first.evaluate((el) => getComputedStyle(el).cursor);
  if (cursor !== "pointer") {
    throw new Error(`row cursor ${cursor} is not pointer`);
  }
  result.cursor = cursor;

  const checkboxes = page.getByTestId("projects-row-checkbox");
  const boxCount = await checkboxes.count();
  result.checkboxCount = boxCount;
  if (boxCount < 1) throw new Error("no row checkboxes");

  const selectN = Math.min(2, boxCount);
  for (let i = 0; i < selectN; i++) {
    await checkboxes.nth(i).check();
  }
  if (new URL(page.url()).pathname !== "/projects") {
    throw new Error(`checkbox navigated away: ${page.url()}`);
  }
  result.checkboxStay = true;

  const bar = page.getByTestId("projects-bulk-bar");
  await bar.waitFor({ timeout: 5000 });
  result.bulkBarText = ((await bar.textContent()) ?? "").trim();

  const bulkBtn = page.getByTestId("bulk-delete-projects");
  const bulkColor = await bulkBtn.evaluate(
    (el) => getComputedStyle(el).backgroundColor
  );
  if (!isReddish(bulkColor)) {
    throw new Error(`Delete selected is not red: ${bulkColor}`);
  }
  result.bulkBtnColor = bulkColor;
  assertSquare(
    "bulk delete button",
    await bulkBtn.evaluate((el) => getComputedStyle(el).borderRadius)
  );

  await bulkBtn.click();
  const headingName =
    selectN === 1 ? "Delete project?" : `Delete ${selectN} projects?`;
  await page.getByRole("heading", { name: headingName }).waitFor({
    timeout: 8000,
  });
  if (new URL(page.url()).pathname !== "/projects") {
    throw new Error(`bulk delete left /projects: ${page.url()}`);
  }

  const confirmBtn = page.getByRole("button", {
    name: selectN === 1 ? "Delete project" : `Delete ${selectN} projects`,
  });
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

  const names = page.getByTestId("bulk-delete-project-names");
  result.listedNames = ((await names.textContent()) ?? "").trim();
  if (!result.listedNames) throw new Error("confirm list empty");

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(
      `screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`
    );
  }

  await page.getByRole("button", { name: "Cancel" }).click();
  await page
    .getByRole("heading", { name: headingName })
    .waitFor({ state: "hidden", timeout: 8000 });
  result.cancelled = true;

  const stillCount = await rows.count();
  if (stillCount !== count) {
    throw new Error(`cancel deleted rows: ${count} → ${stillCount}`);
  }
  result.rowsAfterCancel = stillCount;

  const codes = [];
  for (let i = 0; i < count; i++) {
    codes.push(await rows.nth(i).getAttribute("data-project-code"));
  }
  result.codes = codes;

  const projectId = await first.getAttribute("data-project-id");
  if (!projectId) throw new Error("row missing data-project-id");
  await first.getByTestId("projects-row-status").click();
  await page.waitForURL((u) => u.pathname.includes(`/projects/${projectId}`), {
    timeout: 15000,
  });
  result.rowClick = { projectId, url: page.url() };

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
