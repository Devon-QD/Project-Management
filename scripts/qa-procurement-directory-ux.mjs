/**
 * Procurement subpages match Directory: modal add, ⋮ Edit/Delete,
 * select-to-edit panel, square frost. Cleans leftover QA rows.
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
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-directory-ux"
);

const stamp = Date.now().toString(36).slice(-5);
const SUP_NAME = `Sup UX ${stamp}`;
const SUP_RENAMED = `Sup UX ${stamp} Ltd`;
const PR_LOOSE = `PR UX ${stamp}`;
const PR_ATTACHED = `PR UX att ${stamp}`;
const PO_DESC = `PO UX ${stamp}`;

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

async function shot(page, result, name) {
  await page.screenshot({ path: path.join(OUT_DIR, name), fullPage: true });
  result.shots.push(name);
}

async function pickCostCode(scope) {
  const costSelect = scope.getByLabel("Cost code");
  const costValue = await costSelect.locator("option").nth(1).getAttribute("value");
  if (!costValue) throw new Error("no cost code options");
  await costSelect.selectOption(costValue);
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
  suppliers: {
    inlineCreate: null,
    addModal: false,
    created: false,
    selectedShowsEdit: false,
    renamed: false,
    menuDeleteRed: false,
    confirmRed: false,
    leftoverRemoved: false,
  },
  requests: {
    inlineCreate: null,
    addModal: false,
    created: false,
    selectedShowsEdit: false,
    menuDeleteRed: false,
    confirmRed: false,
    looseDeleted: false,
    attachedBlocked: false,
    blockReason: null,
    leftoverRemoved: false,
  },
  orders: {
    inlineCreate: null,
    addModal: false,
    created: false,
    selectedShowsEdit: false,
    menuDeleteRed: false,
    confirmRed: false,
    leftoverRemoved: false,
  },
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

  // --- Suppliers ---
  await page.goto(`${BASE}/procurement/suppliers`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("suppliers-list").waitFor({ timeout: 15000 });
  await page.getByLabel("Search suppliers").fill("Sup UX");
  for (let i = 0; i < 8; i++) {
    const leftover = page.getByTestId("supplier-row").first();
    if ((await leftover.count()) === 0) break;
    const label = await leftover.getAttribute("data-supplier-name");
    if (!label || !label.startsWith("Sup UX")) break;
    await leftover.getByTestId("supplier-row-menu").click();
    await page.getByTestId("supplier-row-menu-delete").click();
    const dlg = page.getByRole("dialog");
    await dlg.waitFor();
    const del = dlg.getByRole("button", { name: /^Delete company$/i });
    if ((await del.count()) === 0) {
      await dlg.getByRole("button", { name: /^OK$|^Cancel$/i }).click();
      break;
    }
    await del.click();
    await page.waitForTimeout(600);
  }
  await page.getByLabel("Search suppliers").fill("");
  result.suppliers.inlineCreate = await page
    .locator("form h2", { hasText: "Add supplier" })
    .count();
  await shot(page, result, "suppliers-list.png");

  await page.getByTestId("add-supplier").click();
  const supDialog = page.getByTestId("add-supplier-dialog");
  await supDialog.waitFor({ timeout: 8000 });
  result.suppliers.addModal = true;
  await shot(page, result, "suppliers-add-modal.png");
  await supDialog.getByLabel("Name").fill(SUP_NAME);
  await page.getByTestId("add-supplier-submit").click();
  const supRow = page.locator(
    `[data-testid="supplier-row"][data-supplier-name="${SUP_NAME}"]`
  );
  await supRow.waitFor({ timeout: 15000 });
  result.suppliers.created = true;
  await supRow.click();
  const supEdit = page.getByTestId("suppliers-edit-form");
  await supEdit.waitFor({ timeout: 8000 });
  result.suppliers.selectedShowsEdit = true;
  await shot(page, result, "suppliers-select-edit.png");
  await supEdit.getByLabel(/Edit name/i).fill(SUP_RENAMED);
  await supEdit.getByRole("button", { name: /^Save$/i }).click();
  await page.getByRole("status").filter({ hasText: "Saved." }).waitFor({
    timeout: 15000,
  });
  await page
    .locator(`[data-testid="supplier-row"][data-supplier-name="${SUP_RENAMED}"]`)
    .waitFor({ timeout: 15000 });
  result.suppliers.renamed = true;

  await page.getByTestId("suppliers-edit-panel").getByTestId("supplier-row-menu").click();
  const supDelete = page.getByTestId("supplier-row-menu-delete");
  await supDelete.waitFor();
  result.suppliers.menuDeleteRed = isRedText(
    await supDelete.evaluate((el) => getComputedStyle(el).color)
  );
  await supDelete.click();
  const supConfirm = page.getByRole("dialog");
  await supConfirm.waitFor();
  const supConfirmBtn = supConfirm.getByRole("button", { name: /^Delete company$/i });
  result.suppliers.confirmRed = isRedBg(
    await supConfirmBtn.evaluate((el) => getComputedStyle(el).backgroundColor)
  );
  await shot(page, result, "suppliers-delete-confirm.png");
  await supConfirmBtn.click();
  await page
    .locator(`[data-supplier-name="${SUP_RENAMED}"]`)
    .waitFor({ state: "detached", timeout: 15000 });
  result.suppliers.leftoverRemoved =
    (await page.locator(`[data-supplier-name="${SUP_NAME}"]`).count()) === 0 &&
    (await page.locator(`[data-supplier-name="${SUP_RENAMED}"]`).count()) === 0;

  // --- Purchase requests ---
  await page.goto(`${BASE}/procurement/requests`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("pr-list").waitFor({ timeout: 15000 });
  await page.getByLabel("Search purchase requests").fill("PR UX");
  for (let i = 0; i < 8; i++) {
    const leftover = page.locator("[data-pr-title]").first();
    if ((await leftover.count()) === 0) break;
    const label = await leftover.getAttribute("data-pr-title");
    if (!label || !label.startsWith("PR UX")) break;
    await leftover.getByTestId("pr-row-menu").click();
    await page.getByTestId("pr-row-menu-delete").click();
    const dlg = page.getByRole("dialog");
    await dlg.waitFor();
    const del = dlg.getByRole("button", { name: /^Delete$/i });
    if ((await del.count()) === 0) {
      await dlg.getByRole("button", { name: /^OK$|^Cancel$/i }).click();
      break;
    }
    await del.click();
    await page.waitForTimeout(600);
  }
  await page.getByLabel("Search purchase requests").fill("");
  result.requests.inlineCreate = await page
    .locator("form h2", { hasText: "New purchase request" })
    .count();
  await shot(page, result, "requests-list.png");

  await page.getByTestId("add-pr").click();
  const prDialog = page.getByTestId("add-pr-dialog");
  await prDialog.waitFor({ timeout: 8000 });
  result.requests.addModal = true;
  await shot(page, result, "requests-add-modal.png");
  await pickCostCode(prDialog);
  await prDialog.getByTestId("pr-title").fill(PR_LOOSE);
  await prDialog.getByTestId("pr-description").fill("Temporary loose line");
  await page.getByTestId("pr-submit").click();
  const prRow = page.locator(`[data-pr-title="${PR_LOOSE}"]`);
  await prRow.waitFor({ timeout: 15000 });
  result.requests.created = true;
  await prRow.click();
  await page.getByTestId("pr-edit-form").waitFor({ timeout: 8000 });
  result.requests.selectedShowsEdit = true;
  await shot(page, result, "requests-select-edit.png");

  await page.getByTestId("pr-edit-panel").getByTestId("pr-row-menu").click();
  const prDelete = page.getByTestId("pr-row-menu-delete");
  await prDelete.waitFor();
  result.requests.menuDeleteRed = isRedText(
    await prDelete.evaluate((el) => getComputedStyle(el).color)
  );
  await prDelete.click();
  const prConfirm = page.getByRole("dialog");
  await prConfirm.waitFor();
  const prConfirmBtn = prConfirm.getByRole("button", { name: /^Delete$/i });
  result.requests.confirmRed = isRedBg(
    await prConfirmBtn.evaluate((el) => getComputedStyle(el).backgroundColor)
  );
  await shot(page, result, "requests-delete-confirm.png");
  await prConfirmBtn.click();
  await page
    .locator(`[data-pr-title="${PR_LOOSE}"]`)
    .waitFor({ state: "detached", timeout: 15000 });
  result.requests.looseDeleted = true;

  await page.getByTestId("add-pr").click();
  const prDialog2 = page.getByTestId("add-pr-dialog");
  await prDialog2.waitFor({ timeout: 8000 });
  await pickCostCode(prDialog2);
  await prDialog2.getByTestId("pr-title").fill(PR_ATTACHED);
  await prDialog2.getByTestId("pr-description").fill("Line to convert");
  await page.getByTestId("pr-submit").click();
  const attRow = page.locator(`[data-pr-title="${PR_ATTACHED}"]`);
  await attRow.waitFor({ timeout: 15000 });
  await attRow.click();
  await page.getByTestId("pr-convert").click();
  await page.getByRole("status").filter({ hasText: /Converted to/i }).waitFor({
    timeout: 15000,
  });
  const convertedMsg = await page.getByRole("status").filter({ hasText: /Converted to/i }).textContent();
  const poFromPr = (convertedMsg ?? "").match(/PO-\d+/)?.[0] ?? null;
  await page.getByTestId("pr-edit-panel").getByTestId("pr-row-menu").click();
  await page.getByTestId("pr-row-menu-delete").click();
  const block = page.getByRole("dialog");
  await block.waitFor();
  const reason = (await block.locator("p").first().textContent()) ?? "";
  result.requests.blockReason = reason.trim();
  if (!/linked to/i.test(reason)) {
    throw new Error(`expected attached block reason, got: ${reason}`);
  }
  result.requests.attachedBlocked = true;
  await shot(page, result, "requests-attached-block.png");
  await block.getByRole("button", { name: /^OK$/i }).click();

  if (poFromPr) {
    await page.goto(`${BASE}/procurement/orders`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("po-list").waitFor({ timeout: 15000 });
    const convPo = page.locator(`[data-po-number="${poFromPr}"]`);
    await convPo.waitFor({ timeout: 15000 });
    await convPo.getByTestId("po-row-menu").click();
    await page.getByTestId("po-row-menu-delete").click();
    const convConfirm = page.getByRole("dialog");
    await convConfirm.waitFor();
    await convConfirm.getByRole("button", { name: /^Delete$/i }).click();
    await convPo.waitFor({ state: "detached", timeout: 15000 });
  }

  await page.goto(`${BASE}/procurement/requests`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("pr-list").waitFor({ timeout: 15000 });
  const leftoverPr = page.locator(`[data-pr-title="${PR_ATTACHED}"]`);
  if ((await leftoverPr.count()) > 0) {
    await leftoverPr.getByTestId("pr-row-menu").click();
    await page.getByTestId("pr-row-menu-delete").click();
    const leftoverConfirm = page.getByRole("dialog");
    await leftoverConfirm.waitFor();
    const delBtn = leftoverConfirm.getByRole("button", { name: /^Delete$/i });
    if (await delBtn.count()) {
      await delBtn.click();
      await leftoverPr.waitFor({ state: "detached", timeout: 15000 });
    } else {
      await leftoverConfirm.getByRole("button", { name: /^OK$/i }).click();
      throw new Error("attached PR still blocked after PO delete");
    }
  }
  result.requests.leftoverRemoved =
    (await page.locator(`[data-pr-title="${PR_LOOSE}"]`).count()) === 0 &&
    (await page.locator(`[data-pr-title="${PR_ATTACHED}"]`).count()) === 0;

  // --- Purchase orders ---
  await page.goto(`${BASE}/procurement/orders`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("po-list").waitFor({ timeout: 15000 });
  result.orders.inlineCreate = await page
    .locator("form h2", { hasText: "New purchase order" })
    .count();
  await shot(page, result, "orders-list.png");

  await page.getByTestId("add-po").click();
  const poDialog = page.getByTestId("add-po-dialog");
  await poDialog.waitFor({ timeout: 8000 });
  result.orders.addModal = true;
  await shot(page, result, "orders-add-modal.png");
  await pickCostCode(poDialog);
  await poDialog.getByTestId("po-description").fill(PO_DESC);
  await page.getByTestId("add-po-submit").click();
  await page.getByTestId("po-edit-form").waitFor({ timeout: 15000 });
  result.orders.created = true;
  result.orders.selectedShowsEdit = true;
  const createdNumber = (
    await page.getByTestId("po-edit-form").locator("h2").textContent()
  )?.trim();
  await shot(page, result, "orders-select-edit.png");

  await page.getByTestId("po-edit-panel").getByTestId("po-row-menu").click();
  const poDelete = page.getByTestId("po-row-menu-delete");
  await poDelete.waitFor();
  result.orders.menuDeleteRed = isRedText(
    await poDelete.evaluate((el) => getComputedStyle(el).color)
  );
  await poDelete.click();
  const poConfirm = page.getByRole("dialog");
  await poConfirm.waitFor();
  const poConfirmBtn = poConfirm.getByRole("button", { name: /^Delete$/i });
  result.orders.confirmRed = isRedBg(
    await poConfirmBtn.evaluate((el) => getComputedStyle(el).backgroundColor)
  );
  await shot(page, result, "orders-delete-confirm.png");
  await poConfirmBtn.click();
  if (createdNumber) {
    await page
      .locator(`[data-po-number="${createdNumber}"]`)
      .waitFor({ state: "detached", timeout: 15000 });
  }
  result.orders.leftoverRemoved = createdNumber
    ? (await page.locator(`[data-po-number="${createdNumber}"]`).count()) === 0
    : true;

  result.ok =
    result.suppliers.inlineCreate === 0 &&
    result.suppliers.addModal &&
    result.suppliers.created &&
    result.suppliers.selectedShowsEdit &&
    result.suppliers.renamed &&
    result.suppliers.menuDeleteRed &&
    result.suppliers.confirmRed &&
    result.suppliers.leftoverRemoved &&
    result.requests.inlineCreate === 0 &&
    result.requests.addModal &&
    result.requests.created &&
    result.requests.selectedShowsEdit &&
    result.requests.menuDeleteRed &&
    result.requests.confirmRed &&
    result.requests.looseDeleted &&
    result.requests.attachedBlocked &&
    result.requests.leftoverRemoved &&
    result.orders.inlineCreate === 0 &&
    result.orders.addModal &&
    result.orders.created &&
    result.orders.selectedShowsEdit &&
    result.orders.menuDeleteRed &&
    result.orders.confirmRed &&
    result.orders.leftoverRemoved;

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
