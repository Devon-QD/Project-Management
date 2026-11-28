/** Capture Adventure Housing dates on /projects. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/adventure-dates"
);
const EXPECT_START = "2026-04-23";
const EXPECT_END = "2027-10-22";
const REQUIRE_DATES = process.env.REQUIRE_ADVENTURE_DATES !== "0";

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
  media: MEDIA,
  url: `${BASE}/projects`,
  health: null,
  rows: [],
  adventure: null,
};

try {
  fs.mkdirSync(MEDIA, { recursive: true });
  result.unlock = await unlockD3serv();
  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json().catch(() => ({ status: healthRes.status }));
  await loginAdmin(page);
  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("heading", { name: "Projects" }).waitFor();

  const rows = page.locator('[data-testid="projects-list-row"]');
  const count = await rows.count();
  result.rowCount = count;
  if (count < 1) throw new Error("projects list is empty");

  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    const code = (await row.getAttribute("data-project-code")) ?? "";
    const name = ((await row.locator("td").nth(2).textContent()) ?? "").trim();
    const datesCell = row.getByTestId("projects-row-dates");
    const dates =
      (await datesCell.count()) > 0
        ? ((await datesCell.textContent()) ?? "").trim()
        : ((await row.locator("td").nth(6).textContent()) ?? "").trim();
    const rec = { i, code, name, dates };
    result.rows.push(rec);
    if (/adventure/i.test(name) || /adventure/i.test(code)) {
      result.adventure = rec;
    }
  }

  if (!result.adventure) {
    throw new Error(
      `Adventure Housing row not found. rows=${JSON.stringify(result.rows)}`
    );
  }

  const listShot = path.join(MEDIA, REQUIRE_DATES ? "projects-list.png" : "before.png");
  await page.screenshot({ path: listShot, fullPage: false });
  result.listShot = listShot;

  const adventureRow = rows.nth(result.adventure.i);
  await adventureRow.scrollIntoViewIfNeeded();
  const rowShot = path.join(MEDIA, REQUIRE_DATES ? "adventure-row.png" : "before-row.png");
  await adventureRow.screenshot({ path: rowShot });
  result.rowShot = rowShot;

  const dates = result.adventure.dates.replace(/\s+/g, " ");
  result.adventureDates = dates;
  if (REQUIRE_DATES) {
    if (!dates.includes(EXPECT_START) || !dates.includes(EXPECT_END)) {
      throw new Error(
        `Adventure dates were “${dates}”; expected ${EXPECT_START} → ${EXPECT_END}`
      );
    }
    if (dates.includes("—")) {
      throw new Error(`Adventure dates still blank: ${dates}`);
    }
  }

  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    await page.screenshot({
      path: path.join(MEDIA, "error.png"),
      fullPage: true,
    });
    result.failShot = path.join(MEDIA, "error.png");
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(MEDIA, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
