/** QA org MFA switch: default OFF skips /login/mfa; ON keeps d3serv Password1 + 123456. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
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

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.MFA_SWITCH_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/mfa-switch.png"
  );

async function loginAdmin(page, { expectMfa }) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  const onMfa = page.url().includes("/login/mfa");
  if (expectMfa && !onMfa) {
    throw new Error(`expected /login/mfa, landed ${page.url()}`);
  }
  if (!expectMfa && onMfa) {
    throw new Error(`expected skip MFA, landed ${page.url()}`);
  }
  if (onMfa) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

async function logout(page) {
  await page.getByTestId("profile-badge").click({ timeout: 8000 });
  await page.getByRole("menuitem", { name: /log out/i }).click({ timeout: 8000 });
  await page.waitForURL((u) => u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});

const result = { ok: false, out: OUT, checks: [] };

function check(name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  result.unlock = await unlockD3serv();

  await loginAdmin(page, { expectMfa: false });
  check("login_off_skips_mfa", true, page.url());

  await page.goto(`${BASE}/settings`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const hub = await page.evaluate(() => {
    const tile = document.querySelector("a[href='/settings/security']");
    if (!tile) return { ok: false };
    const cs = getComputedStyle(tile);
    return {
      ok: true,
      radius: cs.borderRadius,
      hasDense: tile.classList.contains("panel-dense"),
      label: tile.textContent,
    };
  });
  check("hub_security_tile", hub.ok, JSON.stringify(hub));
  const square = /^0px( 0px){0,3}$/.test(hub.radius) || hub.radius === "0px";
  check("hub_tile_square", square, hub.radius);

  await page.goto(`${BASE}/settings/security`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const sw = page.getByTestId("org-mfa-switch");
  await sw.waitFor({ timeout: 15000 });
  const offState = await sw.getAttribute("aria-checked");
  check("switch_default_off", offState === "false", offState);

  const card = await page.evaluate(() => {
    const el = document.querySelector("[data-testid='org-mfa-card']");
    const btn = document.querySelector("[data-testid='org-mfa-switch']");
    if (!el || !btn) return { ok: false };
    return {
      ok: true,
      cardRadius: getComputedStyle(el).borderRadius,
      switchRadius: getComputedStyle(btn).borderRadius,
      thumbRadius: getComputedStyle(btn.firstElementChild).borderRadius,
    };
  });
  check("card_square", /^0px/.test(card.cardRadius), card.cardRadius);
  check("switch_square", /^0px/.test(card.switchRadius), card.switchRadius);

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 400) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }

  await sw.click();
  await page.waitForFunction(
    () =>
      document.querySelector("[data-testid='org-mfa-switch']")?.getAttribute(
        "aria-checked"
      ) === "true",
    { timeout: 10000 }
  );
  check("switch_on", true);

  await logout(page);
  await loginAdmin(page, { expectMfa: true });
  check("login_on_uses_mfa", true, page.url());

  await page.goto(`${BASE}/settings/security`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("org-mfa-switch").click();
  await page.waitForFunction(
    () =>
      document.querySelector("[data-testid='org-mfa-switch']")?.getAttribute(
        "aria-checked"
      ) === "false",
    { timeout: 10000 }
  );
  check("restored_off", true);

  await logout(page);
  await loginAdmin(page, { expectMfa: false });
  check("login_off_again", true, page.url());

  result.build = await page.evaluate(
    () =>
      document.querySelector("[data-testid='app-version']")?.textContent ??
      document.body.innerText.match(/v1\.\d+\.\d+[-\d]*/)?.[0] ??
      null
  );
  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    await page.screenshot({
      path: OUT.replace(/\.png$/, "-error.png"),
      fullPage: true,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
