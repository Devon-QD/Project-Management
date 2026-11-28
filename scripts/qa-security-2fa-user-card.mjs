/** QA: Settings → Security combines org MFA + per-user TOTP into the user card. */
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT =
  process.env.SECURITY_2FA_SHOT ??
  path.join(STORE, "media/security-2fa-user-card.png");

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function decodeBase32(secret) {
  const cleaned = secret.replace(/[\s=-]/g, "").toUpperCase();
  let bits = "";
  for (const ch of cleaned) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function totpAt(secret, atMs = Date.now()) {
  const key = decodeBase32(secret);
  const counter = Math.floor(atMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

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

async function login(page, { email, password, totp }) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  const onMfa = page.url().includes("/login/mfa");
  if (totp) {
    if (!onMfa) throw new Error(`expected /login/mfa, landed ${page.url()}`);
    const code = typeof totp === "function" ? totp() : totp;
    await page.getByLabel(/Authenticator code|code/i).fill(code);
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  } else if (onMfa) {
    throw new Error(`expected skip MFA, landed ${page.url()}`);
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

function isSquare(radius) {
  return /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

const result = {
  ok: false,
  out: OUT,
  checks: [],
  health: null,
  shots: {},
};

function check(name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

let enrolledSecret = null;

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.unlock = await unlock("d3serv@outlook.com");

  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  });

  await login(page, {
    email: "d3serv@outlook.com",
    password: "Password1",
  });

  await page.goto(`${BASE}/settings/security`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await forceDark(page);

  const sidebar = page.locator("aside.pm-sidebar");
  await sidebar.waitFor({ timeout: 15000 });
  check("appshell_sidebar", (await sidebar.count()) > 0, "frosted sidebar");
  check(
    "appshell_profile",
    (await page.getByTestId("profile-badge").count()) > 0,
    "profile badge"
  );

  const card = page.getByTestId("security-user-card");
  await card.waitFor({ timeout: 15000 });
  const layout = await page.evaluate(() => {
    const userCard = document.querySelector("[data-testid='security-user-card']");
    const orgCard = document.querySelector("[data-testid='org-mfa-card']");
    const orgSwitch = document.querySelector("[data-testid='org-mfa-switch']");
    const totp = document.querySelector("[data-testid='user-totp']");
    const h2s = [...document.querySelectorAll("h2")].map((el) =>
      (el.textContent ?? "").trim()
    );
    const html = document.documentElement;
    const canvas = getComputedStyle(document.querySelector(".bg-canvas") ?? html);
    return {
      userInside: Boolean(userCard && orgCard && userCard.contains(orgCard)),
      totpInside: Boolean(userCard && totp && userCard.contains(totp)),
      switchInside: Boolean(userCard && orgSwitch && userCard.contains(orgSwitch)),
      cardRadius: userCard ? getComputedStyle(userCard).borderRadius : null,
      switchRadius: orgSwitch ? getComputedStyle(orgSwitch).borderRadius : null,
      separate2faHeading: h2s.some((t) =>
        /^two-factor authentication$/i.test(t)
      ),
      h2s,
      dark: html.classList.contains("dark"),
      canvasBg: canvas.backgroundColor,
    };
  });
  check("user_card_contains_org_switch", layout.userInside, JSON.stringify(layout));
  check("user_card_contains_totp", layout.totpInside, JSON.stringify(layout));
  check("user_card_contains_switch_control", layout.switchInside);
  check("no_separate_2fa_heading", !layout.separate2faHeading, layout.h2s.join("|"));
  check("user_card_square", isSquare(layout.cardRadius), layout.cardRadius);
  check("switch_square", isSquare(layout.switchRadius), layout.switchRadius);
  check("dark_theme", layout.dark, layout.canvasBg);

  const offState = await page.getByTestId("org-mfa-switch").getAttribute("aria-checked");
  check("switch_default_off", offState === "false", offState);

  await page.screenshot({ path: OUT, fullPage: false });
  result.shots.card = OUT;
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 400) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }

  await page.getByTestId("totp-setup-start").click();
  const secretEl = page.getByTestId("totp-secret");
  await secretEl.waitFor({ timeout: 10000 });
  enrolledSecret = ((await secretEl.textContent()) ?? "").replace(/\s/g, "");
  check("totp_secret_shown", /^[A-Z2-7]{32}$/.test(enrolledSecret), enrolledSecret);

  const setupCode = totpAt(enrolledSecret);
  await page.getByTestId("totp-setup-code").fill(setupCode);
  await page.getByTestId("totp-setup-confirm").click();
  await page.getByTestId("totp-disable-start").waitFor({ timeout: 20000 });
  const enrollErr = await page.locator("[data-testid='user-totp'] [role='alert']").textContent().catch(() => null);
  if (enrollErr) throw new Error(`totp enroll: ${enrollErr}`);
  check("totp_enrolled", true);

  await page.getByTestId("org-mfa-switch").click();
  await page.waitForFunction(
    () => {
      const el = document.querySelector("[data-testid='org-mfa-switch']");
      return (
        el?.getAttribute("aria-checked") === "true" &&
        !el.hasAttribute("disabled")
      );
    },
    { timeout: 15000 }
  );
  await page.getByTestId("org-mfa-state").getByText(/On —/i).waitFor({ timeout: 5000 });
  check("switch_on", true);

  await logout(page);
  await login(page, {
    email: "d3serv@outlook.com",
    password: "Password1",
    totp: () => totpAt(enrolledSecret),
  });
  check("login_uses_user_totp", true, page.url());

  await page.goto(`${BASE}/settings/security`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("org-mfa-switch").click();
  await page.waitForFunction(
    () => {
      const el = document.querySelector("[data-testid='org-mfa-switch']");
      return (
        el?.getAttribute("aria-checked") === "false" &&
        !el.hasAttribute("disabled")
      );
    },
    { timeout: 15000 }
  );

  await page.getByTestId("totp-disable-start").click();
  await page.getByTestId("totp-disable-code").fill(totpAt(enrolledSecret));
  await page.getByTestId("totp-disable-confirm").click();
  await page.getByTestId("totp-setup-start").waitFor({ timeout: 20000 });
  check("totp_disabled", true);

  await logout(page);
  await login(page, {
    email: "d3serv@outlook.com",
    password: "Password1",
  });
  check("login_off_again", true, page.url());

  result.build =
    result.health?.version ??
    (await page.evaluate(
      () =>
        document.querySelector(".pm-sidebar-version")?.textContent ??
        document.body.innerText.match(/v1\.\d+\.\d+[-\d]*/)?.[0] ??
        null
    ));
  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    const errPath = OUT.replace(/\.png$/, "-error.png");
    await page.screenshot({ path: errPath, fullPage: true });
    result.shots.error = errPath;
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
