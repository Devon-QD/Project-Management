/**
 * Site map pin: Settings + New project fields, dashboard OSM pin.
 * Sets the live project's stored pin (no extra sample rows).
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
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/site-map"
);
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const ADDRESS = "Williams Bay, Chaguaramas, Trinidad and Tobago";
const LAT = "10.677000";
const LNG = "-61.641000";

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
  stubGone: false,
  settingsFields: false,
  saved: false,
  dashboardPin: false,
  newProjectFields: false,
  shots: [],
  errors: [],
};

function shot(name) {
  const file = path.join(OUT_DIR, name);
  result.shots.push(name);
  return file;
}

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json().catch(() => null);
  result.version = result.health?.version ?? null;

  await unlockD3serv();
  await loginAdmin(page);

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/dashboard`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const stub = page.getByText(/site pin stub/i);
  result.stubGone = (await stub.count()) === 0;
  if (!result.stubGone) throw new Error("Chaguaramas stub still on dashboard");
  const beforeMap = page.getByTestId(/site-map/);
  await beforeMap.first().waitFor({ timeout: 15000 });
  await beforeMap.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shot("dashboard-before.png"), fullPage: false });

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/settings`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const address = page.getByTestId("site-address");
  await address.waitFor({ timeout: 15000 });
  result.settingsFields =
    (await page.getByTestId("site-lat").count()) === 1 &&
    (await page.getByTestId("site-lng").count()) === 1 &&
    (await page.getByTestId("site-lookup").count()) === 1;
  if (!result.settingsFields) throw new Error("Settings site fields missing");

  await address.fill(ADDRESS);
  await page.getByTestId("site-lat").fill(LAT);
  await page.getByTestId("site-lng").fill(LNG);
  await page.getByTestId("project-site-fields").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shot("settings-site.png"), fullPage: false });
  await page.getByTestId("site-save").click();
  await page.getByText(/Site pin saved/i).waitFor({ timeout: 20000 });
  result.saved = true;

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/dashboard`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const map = page.getByTestId("site-map");
  await map.waitFor({ timeout: 15000 });
  await map.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  const lat = await map.getAttribute("data-site-lat");
  const lng = await map.getAttribute("data-site-lng");
  result.dashboardPin = lat?.startsWith("10.677") && lng?.startsWith("-61.641");
  if (!result.dashboardPin) {
    throw new Error(`dashboard pin mismatch lat=${lat} lng=${lng}`);
  }
  if ((await page.getByText(/Chaguaramas · T&T/i).count()) > 0) {
    throw new Error("old Chaguaramas stub copy still visible");
  }
  await page.screenshot({ path: shot("dashboard-map.png"), fullPage: false });

  await page.goto(`${BASE}/projects/new`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("radio").first().check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("site-address").waitFor({ timeout: 10000 });
  result.newProjectFields =
    (await page.getByTestId("project-site-fields").count()) === 1;
  if (!result.newProjectFields) throw new Error("New project site fields missing");
  await page.getByTestId("project-site-fields").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shot("new-project-site.png"), fullPage: false });

  result.ok =
    result.stubGone &&
    result.settingsFields &&
    result.saved &&
    result.dashboardPin &&
    result.newProjectFields;
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await page.screenshot({ path: shot("error.png"), fullPage: true });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT_DIR, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
