/**
 * Directory UX: Add company modal, ⋮ Delete, select-to-edit, detail panel.
 * Creates one company, screenshots, then deletes it (no leftover sample row).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/directory-ux"
);

const stamp = Date.now().toString(36).slice(-5);
const NAME = `Dir UX ${stamp}`;
const RENAMED = `Dir UX ${stamp} Ltd`;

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

function isRedBg(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.5 && c0 > c1 && c0 > c2;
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
  health: null,
  persistence: null,
  inlineCreateForm: null,
  inlineDeleteButtons: null,
  addOpensModal: false,
  created: false,
  selectedShowsEdit: false,
  renamed: false,
  menuDeleteRed: false,
  confirmRed: false,
  detailEditPanel: false,
  detailMenu: false,
  leftoverRemoved: false,
  shots: [],
  errors: [],
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await unlockD3serv();
  await loginAdmin(page);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.version = health.version ?? null;
  result.health = health.ok ?? null;
  result.persistence = health.persistence ?? null;

  await page.goto(`${BASE}/directory`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("directory-list").waitFor({ timeout: 15000 });

  await page.getByLabel("Search companies").fill("Dir UX");
  for (let i = 0; i < 8; i++) {
    const leftover = page.getByTestId("directory-row").first();
    if ((await leftover.count()) === 0) break;
    const label = await leftover.getAttribute("data-company-name");
    if (!label || !label.startsWith("Dir UX")) break;
    await leftover.getByTestId("directory-company-menu").click();
    await page.getByTestId("directory-company-menu-delete").click();
    await page.getByRole("button", { name: /^Delete company$/i }).click();
    await page.waitForTimeout(600);
  }
  await page.getByLabel("Search companies").fill("");

  result.inlineCreateForm = await page.locator("form h2", { hasText: "Add company" }).count();
  result.inlineDeleteButtons = await page.getByTestId("delete-company").count();

  await page.screenshot({
    path: path.join(OUT_DIR, "list.png"),
    fullPage: true,
  });
  result.shots.push("list.png");

  await page.getByTestId("directory-list").getByTestId("add-company").click();
  const addDialog = page.getByTestId("add-company-dialog");
  await addDialog.waitFor({ timeout: 8000 });
  result.addOpensModal = true;
  await page.screenshot({
    path: path.join(OUT_DIR, "add-modal.png"),
    fullPage: true,
  });
  result.shots.push("add-modal.png");

  await addDialog.getByLabel("Name").fill(NAME);
  await addDialog.locator("select[name='company_type']").selectOption("contractor");
  await page.getByTestId("add-company-submit").click();
  const row = page.locator(`[data-testid="directory-row"][data-company-name="${NAME}"]`);
  await row.waitFor({ timeout: 15000 });
  result.created = true;

  await row.click();
  const editForm = page.getByTestId("directory-edit-form");
  await editForm.waitFor({ timeout: 8000 });
  result.selectedShowsEdit = true;
  await page.screenshot({
    path: path.join(OUT_DIR, "select-edit.png"),
    fullPage: true,
  });
  result.shots.push("select-edit.png");

  await editForm.getByLabel(/Edit name/i).fill(RENAMED);
  await editForm.getByRole("button", { name: /^Save$/i }).click();
  await page.getByRole("status").filter({ hasText: "Saved." }).waitFor({ timeout: 15000 });
  await page
    .locator(`[data-testid="directory-row"][data-company-name="${RENAMED}"]`)
    .waitFor({ timeout: 15000 });
  result.renamed = true;

  await page.getByTestId("directory-edit-panel").getByTestId("directory-company-menu").click();
  const deleteItem = page.getByTestId("directory-company-menu-delete");
  await deleteItem.waitFor();
  const deleteColor = await deleteItem.evaluate((el) => getComputedStyle(el).color);
  result.menuDeleteRed = isRedText(deleteColor);
  if (!result.menuDeleteRed) {
    throw new Error(`Delete item is not red: ${deleteColor}`);
  }
  await deleteItem.click();
  const confirm = page.getByRole("dialog");
  await confirm.waitFor();
  const confirmBtn = confirm.getByRole("button", { name: /^Delete company$/i });
  const confirmColor = await confirmBtn.evaluate(
    (el) => getComputedStyle(el).backgroundColor
  );
  result.confirmRed = isRedBg(confirmColor);
  await page.screenshot({
    path: path.join(OUT_DIR, "delete-confirm.png"),
    fullPage: true,
  });
  result.shots.push("delete-confirm.png");
  await confirm.getByRole("button", { name: /^Cancel$/i }).click();

  await page
    .locator(`[data-testid="directory-row"][data-company-name="${RENAMED}"]`)
    .locator("a")
    .click();
  await page.waitForURL((u) => u.pathname.startsWith("/directory/") && u.pathname !== "/directory", {
    timeout: 15000,
  });
  await page.getByTestId("company-edit-panel").waitFor({ timeout: 15000 });
  result.detailEditPanel = true;
  result.detailMenu =
    (await page.getByTestId("company-edit-panel").getByTestId("directory-company-menu").count()) >
    0;
  await page.screenshot({
    path: path.join(OUT_DIR, "detail.png"),
    fullPage: true,
  });
  result.shots.push("detail.png");

  await page.getByTestId("company-edit-panel").getByTestId("directory-company-menu").click();
  await page.getByTestId("directory-company-menu-delete").click();
  const detailConfirm = page.getByRole("dialog");
  await detailConfirm.waitFor();
  await detailConfirm.getByRole("button", { name: /^Delete company$/i }).click();
  await page.waitForURL((u) => u.pathname === "/directory", { timeout: 15000 });
  await page.getByTestId("directory-list").waitFor({ timeout: 15000 });
  result.leftoverRemoved =
    (await page.locator(`[data-company-name="${RENAMED}"]`).count()) === 0 &&
    (await page.locator(`[data-company-name="${NAME}"]`).count()) === 0;

  result.ok =
    result.inlineCreateForm === 0 &&
    result.inlineDeleteButtons === 0 &&
    result.addOpensModal &&
    result.created &&
    result.selectedShowsEdit &&
    result.renamed &&
    result.menuDeleteRed &&
    result.confirmRed &&
    result.detailEditPanel &&
    result.detailMenu &&
    result.leftoverRemoved;

  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
} catch (e) {
  result.errors.push(String(e?.stack || e));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await page
    .screenshot({ path: path.join(OUT_DIR, "error.png"), fullPage: true })
    .catch(() => {});
  result.shots.push("error.png");
  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
