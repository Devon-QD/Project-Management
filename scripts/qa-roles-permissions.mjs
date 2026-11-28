/** QA /admin/roles: collapsible modules, edit grants, ⋮ menu, ProgressFill. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/roles-permissions");

async function unlock(email) {
  const tokenPath = path.join(ROOT, ".data/backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function forceDark(page) {
  await page.evaluate(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed for ${email}: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login timed out for ${email} at ${page.url()}`);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

const result = {
  ok: false,
  outDir: OUT_DIR,
  checks: [],
  health: null,
  shots: {},
  modules: [],
};

function check(name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.unlock = await unlock("d3serv@outlook.com");

  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });

  await login(page, "d3serv@outlook.com", "Password1");
  await page.goto(`${BASE}/settings`, { waitUntil: "networkidle", timeout: 45000 });
  await forceDark(page);
  const rolesTile = page.getByRole("link", { name: /Roles/i }).first();
  await rolesTile.waitFor({ timeout: 10000 });
  check("settings_tile", true, "Roles card on settings hub");
  await page.screenshot({ path: path.join(OUT_DIR, "settings-hub.png"), fullPage: true });
  result.shots.settingsHub = "settings-hub.png";

  await page.goto(`${BASE}/admin/roles`, { waitUntil: "networkidle", timeout: 45000 });
  await forceDark(page);

  const sidebar = page.locator("aside.pm-sidebar");
  await sidebar.waitFor({ timeout: 15000 });
  check("appshell_sidebar", (await sidebar.count()) > 0, "frosted sidebar");

  const list = page.getByTestId("roles-list");
  await list.waitFor({ timeout: 10000 });
  const panel = page.getByTestId("roles-edit-panel");
  await panel.waitFor({ timeout: 10000 });
  check("split_layout", true, "list + edit panel");

  const viewerRow = page.getByTestId("role-row-Viewer");
  await viewerRow.click();
  await page.getByTestId("role-menu-Viewer").click();
  const menu = page.getByTestId("role-menu-Viewer-content");
  await menu.waitFor({ timeout: 5000 });
  check(
    "kebab_menu",
    (await menu.getByText("Edit").count()) > 0,
    "⋮ Edit on Viewer"
  );
  await page.keyboard.press("Escape");

  const needed = [
    "diary",
    "drawings",
    "qty",
    "cash_flow",
    "mobile",
    "masters",
    "what_if",
    "heatmap",
    "complete",
    "rfis",
    "submittals",
    "contracts",
  ];
  for (const id of needed) {
    const mod = page.getByTestId(`role-module-${id}`);
    const n = await mod.count();
    check(`module_${id}`, n > 0, n ? "present" : "missing");
    result.modules.push(id);
  }

  const fills = page.locator('[role="progressbar"]');
  check("progress_fill", (await fills.count()) > 0, `${await fills.count()} bars`);

  const diary = page.getByTestId("role-module-diary");
  await diary.getByRole("button").first().click();
  await page.getByTestId("perm-diary.view").waitFor({ timeout: 5000 });
  check("collapsible_diary", true, "diary keys visible");
  await page.locator("[data-testid=roles-edit-panel]").screenshot({
    path: path.join(OUT_DIR, "role-edit-diary.png"),
  });
  result.shots.roleEditDiary = "role-edit-diary.png";

  const heatmap = page.getByTestId("role-module-heatmap");
  await heatmap.getByRole("button").first().click();
  const heatView = page.getByTestId("perm-heatmap.view");
  await heatView.waitFor({ timeout: 5000 });
  const wasChecked = await heatView.isChecked();
  await heatView.evaluate((el) => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  });
  const save = page.getByTestId("role-save");
  await save.waitFor({ state: "visible", timeout: 5000 });
  await page.waitForFunction(
    () => {
      const btn = document.querySelector("[data-testid=role-save]");
      return btn && !btn.hasAttribute("disabled") && btn.getAttribute("data-disabled") == null;
    },
    null,
    { timeout: 8000 }
  );
  check("dirty_after_toggle", !(await save.isDisabled()), "Save enabled after toggle");
  await save.click();
  await page.getByRole("status").waitFor({ timeout: 15000 });
  const saved = ((await page.getByRole("status").textContent()) ?? "").includes("Saved");
  check("save_edit", saved, "Viewer heatmap grant saved");

  // restore so we don't leave Viewer changed
  const heatViewAfter = page.getByTestId("perm-heatmap.view");
  if (!(await heatViewAfter.isChecked())) {
    await heatViewAfter.evaluate((el) => {
      el.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, view: window })
      );
    });
    await page.waitForFunction(
      () => {
        const btn = document.querySelector("[data-testid=role-save]");
        return btn && !btn.hasAttribute("disabled") && btn.getAttribute("data-disabled") == null;
      },
      null,
      { timeout: 8000 }
    );
    await save.click();
    await page.getByRole("status").waitFor({ timeout: 15000 });
  }
  check(
    "heatmap_restored",
    await page.getByTestId("perm-heatmap.view").isChecked(),
    "Viewer heatmap.view on"
  );

  await page.screenshot({ path: path.join(OUT_DIR, "roles-page.png"), fullPage: true });
  result.shots.rolesPage = "roles-page.png";

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(OUT_DIR, "roles-mobile.png"), fullPage: true });
  result.shots.rolesMobile = "roles-mobile.png";

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.message ?? err);
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
