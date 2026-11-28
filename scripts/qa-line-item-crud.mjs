/** Capture line-item ⋮ Edit/Delete: loose PR delete + attached block. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/line-item-crud"
);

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
  version: null,
  looseDeleted: false,
  attachedBlocked: false,
  blockReason: null,
  shots: [],
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await unlockD3serv();
  await loginAdmin(page);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.version = health.version ?? health?.app?.version ?? null;

  await page.goto(`${BASE}/procurement/requests`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("create-pr-form").waitFor({ timeout: 15000 });

  const stamp = Date.now().toString(36);
  const looseTitle = `Loose PR ${stamp}`;
  const costSelect = page.getByLabel("Cost code");
  const costValue = await costSelect.locator("option").nth(1).getAttribute("value");
  if (!costValue) throw new Error("no cost code options");
  await costSelect.selectOption(costValue);
  await page.getByTestId("pr-title").fill(looseTitle);
  await page.getByTestId("pr-description").fill("Temporary loose line");
  await page.getByTestId("pr-submit").click();
  await page.locator(`[data-pr-title="${looseTitle}"]`).waitFor({
    timeout: 15000,
  });

  const looseRow = page.locator(`[data-pr-title="${looseTitle}"]`);
  await looseRow.getByTestId("pr-row-menu").click();
  const deleteItem = page.getByTestId("pr-row-menu-delete");
  await deleteItem.waitFor();
  const deleteColor = await deleteItem.evaluate((el) => getComputedStyle(el).color);
  if (!isRedText(deleteColor)) {
    throw new Error(`Delete item is not red: ${deleteColor}`);
  }
  await deleteItem.click();
  const confirm = page.getByRole("dialog");
  await confirm.waitFor();
  const confirmBtn = confirm.getByRole("button", { name: /^Delete$/i });
  const confirmColor = await confirmBtn.evaluate(
    (el) => getComputedStyle(el).backgroundColor
  );
  result.shots.push("loose-confirm.png");
  await page.screenshot({
    path: path.join(OUT_DIR, "loose-confirm.png"),
    fullPage: true,
  });
  await confirmBtn.click();
  await page
    .locator(`[data-pr-title="${looseTitle}"]`)
    .waitFor({ state: "detached", timeout: 15000 });
  result.looseDeleted = true;
  result.shots.push("loose-deleted.png");
  await page.screenshot({
    path: path.join(OUT_DIR, "loose-deleted.png"),
    fullPage: true,
  });

  const attachedTitle = `Attached PR ${stamp}`;
  await costSelect.selectOption(costValue);
  await page.getByTestId("pr-title").fill(attachedTitle);
  await page.getByTestId("pr-description").fill("Line to convert");
  await page.getByTestId("pr-submit").click();
  const attachedRow = page.locator(`[data-pr-title="${attachedTitle}"]`);
  await attachedRow.waitFor({ timeout: 15000 });
  await attachedRow.getByTestId("pr-row-menu").click();
  await page.getByTestId("pr-row-menu-edit").click();
  await page.getByTestId("pr-convert").click();
  await page.waitForTimeout(1500);
  await page.locator(`[data-pr-title="${attachedTitle}"]`).waitFor({
    timeout: 15000,
  });
  await page
    .locator(`[data-pr-title="${attachedTitle}"]`)
    .getByTestId("pr-row-menu")
    .click();
  await page.getByTestId("pr-row-menu-delete").click();
  const block = page.getByRole("dialog");
  await block.waitFor();
  const reason = (await block.locator("p").first().textContent()) ?? "";
  result.blockReason = reason.trim();
  if (!/linked to/i.test(reason)) {
    throw new Error(`expected attached block reason, got: ${reason}`);
  }
  result.attachedBlocked = true;
  result.shots.push("attached-block.png");
  await page.screenshot({
    path: path.join(OUT_DIR, "attached-block.png"),
    fullPage: true,
  });
  await block.getByRole("button", { name: /^OK$/i }).click();

  result.ok =
    result.looseDeleted && result.attachedBlocked && Boolean(result.blockReason);
} catch (err) {
  result.error = String(err);
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(OUT_DIR, "error.png"),
      fullPage: true,
    });
    result.shots.push("error.png");
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

const qaPath = path.join(OUT_DIR, "qa.json");
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(qaPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
