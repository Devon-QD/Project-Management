/** Safari/WebKit HTTPS login on loopback + LAN after document-POST fix. */
import fs from "node:fs";
import path from "node:path";

import { chromium, webkit } from "playwright";

const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/safari-login");
const EMAIL = "d3serv@outlook.com";
const PASSWORD = "Password1";
const URLS = [
  { id: "loop", url: "https://127.0.0.1" },
  { id: "lan", url: "https://10.1.5.37" },
  { id: "localhost", url: "https://localhost" },
];

fs.mkdirSync(OUT, { recursive: true });

const result = {
  ok: false,
  stamp: new Date().toISOString(),
  health: null,
  cases: [],
};

function check(name, ok, detail) {
  result.cases.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function fetchHealth() {
  const res = await fetch("http://127.0.0.1:3000/api/health");
  return res.json();
}

async function loginWebkit(base, id) {
  const browser = await webkit.launch({ headless: true });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: false,
    viewport: { width: 1280, height: 800 },
  });
  const page = await ctx.newPage();
  const rec = { id, base, navError: null, after: null, cookie: null, title: null };
  try {
    await page.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 25000 });
  } catch (e) {
    rec.navError = String(e.message || e).slice(0, 400);
    await browser.close();
    return rec;
  }
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 }),
    page.getByRole("button", { name: /sign in/i }).click(),
  ]);
  rec.after = page.url();
  await page.getByText("Portfolio", { exact: true }).first().waitFor({ timeout: 20000 });
  rec.title = await page.title();
  const cookies = await ctx.cookies();
  rec.cookie = cookies.find((c) => c.name === "pm_tu_session") ?? null;
  const shot = path.join(OUT, `webkit-${id}.png`);
  await page.screenshot({ path: shot, fullPage: false });
  rec.screenshot = shot;
  await browser.close();
  return rec;
}

async function edgeStillUp() {
  const browser = await chromium.launch({
    headless: true,
    channel: "msedge",
  }).catch(() => chromium.launch({ headless: true }));
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto("https://10.1.5.37/login", { waitUntil: "domcontentloaded", timeout: 25000 });
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });
  await page.getByText("Portfolio", { exact: true }).first().waitFor({ timeout: 20000 });
  const shot = path.join(OUT, "edge-lan.png");
  await page.screenshot({ path: shot, fullPage: false });
  const cookies = await ctx.cookies();
  const sess = cookies.find((c) => c.name === "pm_tu_session");
  await browser.close();
  return { url: page.url(), secure: Boolean(sess?.secure), screenshot: shot };
}

result.health = await fetchHealth();
check("health", result.health?.ok && result.health?.persistence?.tls, result.health?.build);

for (const spec of URLS) {
  try {
    const rec = await loginWebkit(spec.url, spec.id);
    result.cases.push({ probe: rec });
    check(
      `webkit_${spec.id}_login`,
      !rec.navError && rec.after && !rec.after.includes("/login") && rec.cookie?.secure,
      rec.navError ?? `${rec.after} secure=${rec.cookie?.secure}`
    );
  } catch (e) {
    check(`webkit_${spec.id}_login`, false, String(e.message || e).slice(0, 400));
  }
}

try {
  const edge = await edgeStillUp();
  result.edge = edge;
  check("edge_lan_login", edge.secure && !edge.url.includes("/login"), edge.url);
} catch (e) {
  check("edge_lan_login", false, String(e.message || e).slice(0, 400));
}

result.ok = result.cases.filter((c) => "ok" in c).every((c) => c.ok);
fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(result.ok ? "QA OK" : "QA FAIL");
if (!result.ok) process.exit(1);
