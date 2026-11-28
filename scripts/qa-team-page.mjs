/**
 * QA project Team page: add still works, remove + confirm, frost/square restyle.
 * Login: d3serv@outlook.com / Password1 (MFA off). No sample/QA rows.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/team-page");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const TEAM_URL = `${BASE}/projects/${PROJECT_ID}/team`;

function check(result, name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

function assertSquare(name, radius) {
  const square = /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
  if (!square) throw new Error(`${name} radius ${radius} is not square`);
}

function isRedText(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.45 && c0 > c1 && c0 > c2;
}

function isReddish(color) {
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (nums.length < 3) return false;
  const [c0, c1, c2] = nums;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 1 : 255;
  return c0 / scale > 0.45 && c1 / scale < 0.4 && c2 / scale < 0.4;
}

async function unlock(email) {
  const tokenPath = path.join(ROOT, ".data/backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(
    `${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`,
    { headers: { "x-backup-token": token } }
  );
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathname = new URL(page.url()).pathname;
    if (pathname.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathname.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed for ${email}: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login timed out for ${email} at ${page.url()}`);
}

async function setTheme(page, theme) {
  await page.evaluate((t) => {
    localStorage.setItem("pm-tu-theme", t);
    document.documentElement.classList.toggle("dark", t === "dark");
    document.documentElement.classList.toggle("light", t === "light");
  }, theme);
}

async function shot(page, result, name) {
  const file = path.join(OUT_DIR, name);
  await page.screenshot({ path: file, fullPage: false });
  const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
  result.shots[name] = { file, bytes };
  if (bytes < 1000) throw new Error(`screenshot tiny: ${file} (${bytes})`);
  return file;
}

/** Remove a non-PM row by display name (leftover from a prior add). */
async function removeNamedMember(page, name) {
  const row = page
    .locator('[data-testid="project-team-row"]', { hasText: name })
    .first();
  if ((await row.count()) === 0) return false;
  const memberId = await row.getAttribute("data-member-id");
  if (!memberId) return false;
  const menuBtn = row.getByTestId(`team-member-menu-${memberId}`);
  if ((await menuBtn.count()) === 0) return false;
  await menuBtn.click();
  const delItem = page.getByTestId(`team-member-menu-${memberId}-delete`);
  await delItem.waitFor({ timeout: 5000 });
  await delItem.click();
  const confirm = page.getByRole("dialog");
  await confirm.getByRole("heading", { name: /Remove / }).waitFor({
    timeout: 8000,
  });
  await confirm.getByRole("button", { name: /^(Delete|Remove me)$/ }).click();
  await confirm.waitFor({ state: "hidden", timeout: 15000 });
  await row.waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
  return true;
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
  url: TEAM_URL,
  projectId: PROJECT_ID,
  checks: [],
  health: null,
  shots: {},
};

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
  await page.goto(TEAM_URL, { waitUntil: "networkidle", timeout: 45000 });
  await setTheme(page, "dark");

  const header = page.getByTestId("project-workspace-header");
  await header.waitFor({ timeout: 15000 });
  const sectionText = await header
    .locator('[data-slot="project-section"]')
    .innerText();
  check(result, "workspace-section-team", sectionText.trim() === "Team", sectionText);

  const stackedTitle = page.locator('[data-slot="page-header"] h2, h2.text-lg.font-semibold');
  check(
    result,
    "no-stacked-team-title",
    (await stackedTitle.count()) === 0,
    await stackedTitle.count()
  );

  const card = page.getByTestId("project-team-card");
  await card.waitFor({ timeout: 8000 });
  const cardRadius = await card.evaluate((el) => getComputedStyle(el).borderRadius);
  assertSquare("team card", cardRadius);
  result.cardRadius = cardRadius;

  const sidebar = page.locator("aside").first();
  check(result, "appshell-sidebar", (await sidebar.count()) > 0);
  check(
    result,
    "version-in-sidebar",
    (await page.getByText(`v${result.health?.version ?? "1.0.182"}`).count()) > 0
  );

  const rows = page.getByTestId("project-team-row");
  const initialCount = await rows.count();
  result.initialCount = initialCount;
  check(result, "populated-or-empty-markup", initialCount >= 0);
  if (initialCount === 0) {
    check(
      result,
      "empty-copy",
      (await page.getByTestId("project-team-empty").count()) === 1
    );
  } else {
    check(result, "populated", initialCount >= 1, `${initialCount} rows`);
    const avatars = card.locator('[data-slot="role-avatar"]');
    check(
      result,
      "avatars",
      (await avatars.count()) === initialCount,
      await avatars.count()
    );
  }

  const lastPm = page.getByTestId("team-last-pm");
  result.lastPmCount = await lastPm.count();
  const menus = page.locator('[data-testid^="team-member-menu-"]:not([data-testid$="-content"]):not([data-testid$="-delete"]):not([data-testid$="-edit"])');
  result.menuCount = await menus.count();
  check(
    result,
    "last-pm-or-remove-menu",
    result.lastPmCount >= 1 || result.menuCount >= 1,
    `lastPm=${result.lastPmCount} menus=${result.menuCount}`
  );

  await shot(page, result, "team-dark.png");

  const addBtn = page.getByTestId("add-member");
  check(result, "add-button", (await addBtn.count()) === 1);
  const addDisabled = await addBtn.isDisabled();
  result.addDisabled = addDisabled;

  if (!addDisabled) {
    await addBtn.click();
    const dialog = page.getByTestId("add-member-dialog");
    await dialog.waitFor({ timeout: 8000 });
    assertSquare(
      "add dialog",
      await dialog.evaluate((el) => getComputedStyle(el).borderRadius)
    );
    await shot(page, result, "add-dialog.png");

    const options = dialog.locator('select[name="user_id"] option');
    const optionCount = await options.count();
    check(result, "add-candidates", optionCount >= 1, optionCount);
    const addedName = ((await options.first().textContent()) ?? "").split(" (")[0].trim();
    result.addedName = addedName;

    await dialog.getByTestId("add-member-submit").click();
    await dialog.waitFor({ state: "hidden", timeout: 15000 });
    const addedRow = page
      .locator('[data-testid="project-team-row"]', { hasText: addedName })
      .first();
    await addedRow.waitFor({ timeout: 15000 });
    const afterAdd = await page.getByTestId("project-team-row").count();
    check(result, "add-increases", afterAdd === initialCount + 1, `${initialCount} -> ${afterAdd}`);

    const newRow = page.locator(`[data-testid="project-team-row"]`, {
      hasText: addedName,
    }).last();
    await newRow.waitFor({ timeout: 8000 });
    const memberId = await newRow.getAttribute("data-member-id");
    check(result, "added-row-id", Boolean(memberId), memberId);

    const menuBtn = newRow.getByTestId(`team-member-menu-${memberId}`);
    await menuBtn.click();
    const menu = page.getByTestId(`team-member-menu-${memberId}-content`);
    await menu.waitFor({ timeout: 5000 });
    assertSquare("overflow menu", await menu.evaluate((el) => getComputedStyle(el).borderRadius));
    const delItem = page.getByTestId(`team-member-menu-${memberId}-delete`);
    await delItem.waitFor({ timeout: 5000 });
    const delColor = await delItem.evaluate((el) => getComputedStyle(el).color);
    if (!isRedText(delColor)) throw new Error(`Delete is not red: ${delColor}`);
    result.deleteItemColor = delColor;
    await shot(page, result, "menu-delete.png");

    await delItem.click();
    const confirm = page.getByRole("dialog");
    await confirm.getByRole("heading", { name: /Remove / }).waitFor({ timeout: 8000 });
    const confirmBtn = confirm.getByRole("button", { name: /^(Delete|Remove me)$/ });
    const confirmColor = await confirmBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
    if (!isReddish(confirmColor)) throw new Error(`confirm is not red: ${confirmColor}`);
    result.confirmColor = confirmColor;
    await shot(page, result, "confirm-remove.png");

    await confirmBtn.click();
    await confirm.waitFor({ state: "hidden", timeout: 15000 });
    await page.waitForTimeout(400);
    const afterRemove = await page.getByTestId("project-team-row").count();
    check(
      result,
      "remove-restores-count",
      afterRemove === initialCount,
      `${afterAdd} -> ${afterRemove} (want ${initialCount})`
    );
    const stillThere = page.locator(`[data-testid="project-team-row"]`, {
      hasText: addedName,
    });
    check(
      result,
      "removed-name-gone",
      (await stillThere.count()) === 0,
      await stillThere.count()
    );
  } else {
    await shot(page, result, "add-disabled.png");
    check(result, "add-still-present", true, "button present but no free org users");
  }

  // Prior add landed in SQL while the UI stayed stale. Restore CHAG-01 to
  // Kevin / Sara / Anya (Devon Dumas was not on this team before this task).
  result.cleanedLeftoverDevon = await removeNamedMember(page, "Devon Dumas");

  await setTheme(page, "light");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForTimeout(200);
  await shot(page, result, "team-light.png");
  await setTheme(page, "dark");
  await page.emulateMedia({ colorScheme: "dark" });

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = err instanceof Error ? err.message : String(err);
  try {
    await shot(page, result, "error.png");
  } catch {
    /* ignore */
  }
} finally {
  const qaPath = path.join(OUT_DIR, "qa.json");
  fs.writeFileSync(qaPath, JSON.stringify(result, null, 2));
  await browser.close();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
