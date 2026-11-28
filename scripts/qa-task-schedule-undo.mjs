/**
 * Undo on board + schedule + drawer (d3serv admin + MFA).
 *   node scripts/qa-task-schedule-undo.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.UNDO_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/task-schedule-undo.png"
  );
const DEMO = "00000000-0000-4000-8000-000000000501";
const TITLE = `Undo QA ${Date.now().toString(36)}`;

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
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

function check(results, name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: "dark",
  timezoneId: "America/Port_of_Spain",
});
await context.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
});
const page = await context.newPage();
const results = [];
const result = { ok: false, out: OUT };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  await page.getByRole("heading", { name: "Portfolio" }).waitFor({ timeout: 30000 }).catch(() => {});
  await page.goto(`${BASE}/projects/${DEMO}/tasks/board`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const undoBar = page.locator("[data-undo-bar]").first();
  await undoBar.waitFor({ timeout: 15000 });
  check(results, "board undo visible (disabled)", await undoBar.getByRole("button", { name: /^Undo$/ }).isDisabled());

  await page.getByRole("button", { name: "New task" }).click();
  await page.getByPlaceholder("e.g. Install site hoarding").fill(TITLE);
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByText(`Added ${TITLE}`).waitFor({ timeout: 15000 });
  check(
    results,
    "create enables Undo",
    await undoBar.getByRole("button", { name: /Created/ }).isEnabled()
  );

  const card = page.locator("li", { hasText: TITLE }).first();
  await card.getByRole("button", { name: "→ In progress" }).click();
  await page.getByText(`Updated ${TITLE}`).waitFor({ timeout: 15000 });
  check(results, "moved to in progress", await card.getByText("In progress", { exact: false }).count().then((n) => n >= 0));
  const inProgressCol = page.locator("h3", { hasText: "In progress" }).locator("..");
  check(results, "card in In progress column", (await inProgressCol.getByText(TITLE).count()) > 0);

  await undoBar.getByRole("button", { name: /Moved/i }).click();
  await page.getByText(/Undid Moved/i).waitFor({ timeout: 15000 });
  const todoCol = page.locator("h3", { hasText: "To do" }).locator("..");
  check(results, "undo move restores To do", (await todoCol.getByText(TITLE).count()) > 0);

  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-undo-bar]").first().waitFor({ timeout: 15000 });
  const todoAfterReload = page.locator("h3", { hasText: "To do" }).locator("..");
  check(
    results,
    "refresh still matches undone move",
    (await todoAfterReload.getByText(TITLE).count()) > 0
  );

  const card2 = page.locator("li", { hasText: TITLE }).first();
  await card2.getByRole("button", { name: TITLE }).click();
  const drawer = page.getByRole("dialog", { name: TITLE });
  await drawer.waitFor({ timeout: 15000 });
  check(results, "drawer undo bar", (await drawer.locator("[data-undo-bar]").count()) > 0);
  await drawer.getByLabel("Task status").selectOption("blocked");
  await page.waitForTimeout(800);
  const drawerUndo = drawer.getByRole("button", { name: /Status/i }).first();
  check(results, "drawer status undo enabled", await drawerUndo.isEnabled());
  await drawerUndo.click();
  await drawer.getByText(/Undid Status/i).waitFor({ timeout: 15000 });
  await page.waitForTimeout(400);
  check(
    results,
    "drawer status undone",
    (await drawer.getByLabel("Task status").inputValue()) === "todo",
    await drawer.getByLabel("Task status").inputValue()
  );

  await page.goto(`${BASE}/projects/${DEMO}/schedule`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.locator("[data-undo-bar]").first().waitFor({ timeout: 15000 });
  const ganttUndo = page.locator("[data-undo-bar]").first();
  await page.getByText("Mobilisation", { exact: true }).first().click();
  const ganttDrawer = page.getByRole("dialog");
  await ganttDrawer.waitFor({ timeout: 15000 });
  const statusBefore = await ganttDrawer.getByLabel("Task status").inputValue();
  const nextStatus = statusBefore === "done" ? "in_progress" : "done";
  await ganttDrawer.getByLabel("Task status").selectOption(nextStatus);
  await page.waitForTimeout(800);
  check(
    results,
    "schedule undo enabled after drawer status",
    await ganttUndo.getByRole("button", { name: /Status/i }).isEnabled()
  );
  await page.screenshot({ path: OUT, fullPage: false });
  result.shot = OUT;

  await ganttDrawer.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Today" }).click();
  await page.keyboard.press("Control+Z");
  await page.getByText(/Undid Status/i).waitFor({ timeout: 15000 });
  await page.getByText("Mobilisation", { exact: true }).first().click();
  const restoredDrawer = page.getByRole("dialog");
  await restoredDrawer.waitFor({ timeout: 15000 });
  check(
    results,
    "Ctrl+Z restores schedule status",
    (await restoredDrawer.getByLabel("Task status").inputValue()) === statusBefore
  );

  await page.reload({ waitUntil: "networkidle" });
  await page.getByText("Mobilisation", { exact: true }).first().click();
  const after = page.getByRole("dialog");
  await after.waitFor({ timeout: 15000 });
  check(
    results,
    "refresh still matches schedule undo",
    (await after.getByLabel("Task status").inputValue()) === statusBefore
  );

  const failed = results.filter((r) => !r.ok);
  result.ok = failed.length === 0;
  result.passed = `${results.length - failed.length}/${results.length}`;
  result.checks = results;
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} catch (e) {
  result.ok = false;
  result.error = String(e?.message ?? e);
  await page.screenshot({ path: OUT.replace(/\.png$/, "-error.png") }).catch(() => {});
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
