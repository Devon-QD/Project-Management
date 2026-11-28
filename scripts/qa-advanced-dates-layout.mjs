/**
 * Capture media/advanced-dates-layout.png — Advanced custom per-step dates
 * with name + start/finish on one row. Uses the live Jetty package; does not
 * create or delete. Login: d3serv@outlook.com / Password1 (MFA off).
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
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/advanced-dates-layout.png"
);
const OUT = process.env.ADV_DATES_SHOT ?? STORE_MEDIA;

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

async function closePackageMenu(page) {
  const content = page.getByTestId("package-card-menu-content");
  if (await content.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await content.waitFor({ state: "hidden", timeout: 5000 });
  }
}

async function openPackageMenu(page) {
  const content = page.getByTestId("package-card-menu-content");
  const item = page.getByTestId("package-view-advanced");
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

function midY(box) {
  return box.y + box.height / 2;
}

function sameRow(a, b, slop = 10) {
  return Math.abs(midY(a) - midY(b)) <= Math.max(a.height, b.height) / 2 + slop;
}

function gapAfter(left, right) {
  return right.x - (left.x + left.width);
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

  if (!(await page.getByTestId("create-package-form").count())) {
    await page.getByTestId("new-package").first().click();
    await page.getByTestId("create-package-form").waitFor({ timeout: 8000 });
  }
  await page.getByTestId("create-advanced-toggle").check();
  await page.getByTestId("create-advanced-dates").waitFor({ timeout: 5000 });
  const createStart = page.getByTestId("create-step-start-a_prf");
  await createStart.waitFor({ timeout: 5000 });
  const createRow = createStart.locator("xpath=ancestor::li[1]");
  const createName = createRow.locator("span.font-medium").first();
  const createFinish = page.getByTestId("create-step-end-a_prf");
  const createNameBox = await createName.boundingBox();
  const createStartBox = await createStart.boundingBox();
  const createFinishBox = await createFinish.boundingBox();
  if (!createNameBox || !createStartBox || !createFinishBox) {
    throw new Error("create advanced boxes missing");
  }
  if (!sameRow(createNameBox, createStartBox)) {
    throw new Error(
      `create name not on same row as start: name y=${createNameBox.y} start y=${createStartBox.y}`
    );
  }
  const createGap = gapAfter(createNameBox, createStartBox);
  if (createGap > 56) {
    throw new Error(`create name too far from start: gap ${createGap}px`);
  }
  result.create = {
    sameRow: true,
    nameToStartGap: Math.round(createGap),
    startToFinishGap: Math.round(gapAfter(createStartBox, createFinishBox)),
  };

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

  const dateRow = page.getByTestId("step-date-row-a_prf");
  await dateRow.waitFor({ timeout: 5000 });
  const viewName = dateRow.locator("p.font-medium").first();
  const viewStart = page.getByTestId("step-start-a_prf");
  const viewFinish = page.getByTestId("step-end-a_prf");
  const viewDays = page.getByTestId("step-calendar-days-a_prf");
  const nameBox = await viewName.boundingBox();
  const startBox = await viewStart.boundingBox();
  const finishBox = await viewFinish.boundingBox();
  const daysBox = await viewDays.boundingBox();
  if (!nameBox || !startBox || !finishBox || !daysBox) {
    throw new Error("advanced view boxes missing");
  }
  if (!sameRow(nameBox, startBox) || !sameRow(nameBox, finishBox)) {
    throw new Error(
      `view name not on same row as dates: name y=${nameBox.y} start y=${startBox.y} finish y=${finishBox.y}`
    );
  }
  if (!sameRow(finishBox, daysBox)) {
    throw new Error(
      `calendar days not next to dates: finish y=${finishBox.y} days y=${daysBox.y}`
    );
  }
  const nameGap = gapAfter(nameBox, startBox);
  if (nameGap > 64) {
    throw new Error(`view name too far from start: gap ${nameGap}px`);
  }
  const daysGap = gapAfter(finishBox, daysBox);
  if (daysGap > 48) {
    throw new Error(`calendar days too far from finish: gap ${daysGap}px`);
  }
  result.view = {
    sameRow: true,
    nameToStartGap: Math.round(nameGap),
    finishToDaysGap: Math.round(daysGap),
    calendarDays: ((await viewDays.innerText()) ?? "").trim(),
  };

  await page.getByTestId("phase-panel-A").scrollIntoViewIfNeeded();
  await tracker.scrollIntoViewIfNeeded();
  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 1000) {
    throw new Error(
      `screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`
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
