/** Two HTTP sessions on the LAN URL (no Caddy/TLS, cookies Secure=false). */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const LAN = process.env.LAN_IP ?? "10.1.5.37";
const BASE = process.env.BASE_URL ?? `http://${LAN}:3000`;
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/http-login-no-tls.png");
const JSON_OUT = path.join(STORE, "media/http-login-no-tls.json");

function loadBackupToken() {
  return fs.readFileSync(path.join(ROOT, ".data/backup.token"), "utf8").trim();
}

async function unlock(email) {
  const res = await fetch(`${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`, {
    headers: { "x-backup-token": loadBackupToken() },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

function cookieSummary(cookies) {
  const session = cookies.find((c) => c.name === "pm_tu_session");
  return {
    hasSession: Boolean(session),
    secure: session?.secure ?? null,
    httpOnly: session?.httpOnly ?? null,
    sameSite: session?.sameSite ?? null,
    domain: session?.domain ?? null,
  };
}

fs.mkdirSync(path.dirname(SHOT), { recursive: true });

const result = {
  ok: false,
  stamp: new Date().toISOString(),
  base: BASE,
  health: null,
  sessions: [],
  screenshot: SHOT,
};

const browser = await chromium.launch({ headless: true });
const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page1 = await ctx1.newPage();
const page2 = await ctx2.newPage();

try {
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await unlock("d3serv@outlook.com");
  await unlock("pm@pm-tu.local");

  await login(page1, "d3serv@outlook.com", "Password1");
  const cookies1 = cookieSummary(await ctx1.cookies());
  result.sessions.push({
    n: 1,
    email: "d3serv@outlook.com",
    url: page1.url(),
    title: await page1.title(),
    cookies: cookies1,
  });

  await login(page2, "pm@pm-tu.local", "Password123!");
  const cookies2 = cookieSummary(await ctx2.cookies());
  result.sessions.push({
    n: 2,
    email: "pm@pm-tu.local",
    url: page2.url(),
    title: await page2.title(),
    cookies: cookies2,
  });

  const banner = [
    BASE,
    "session 2 of 2",
    result.sessions[1].email,
    `cookie Secure=${cookies2.secure}`,
    `health.tls=${result.health?.persistence?.tls}`,
  ].join(" · ");
  await page2.evaluate((text) => {
    const el = document.createElement("div");
    el.setAttribute("data-qa", "http-login-banner");
    el.textContent = text;
    el.style.cssText =
      "position:fixed;z-index:2147483647;left:0;right:0;top:0;padding:10px 16px;" +
      "font:600 14px/1.3 ui-sans-serif,system-ui;background:#111;color:#fff;";
    document.body.prepend(el);
  }, banner);
  await page2.screenshot({ path: SHOT, fullPage: false });

  const httpOrigin = BASE.startsWith("http://");
  const bothLoggedIn = result.sessions.every(
    (s) => s.cookies.hasSession && !new URL(s.url).pathname.startsWith("/login")
  );
  const cookiesInsecure = result.sessions.every((s) => s.cookies.secure === false);
  const tlsOff = result.health?.persistence?.tls === false;
  result.ok = httpOrigin && bothLoggedIn && cookiesInsecure && tlsOff && result.health?.ok === true;
  if (!result.ok) {
    result.fail = {
      httpOrigin,
      bothLoggedIn,
      cookiesInsecure,
      tlsOff,
      healthOk: result.health?.ok === true,
    };
  }
} catch (err) {
  result.error = String(err?.stack || err);
} finally {
  await browser.close();
  fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
