/**
 * Live Adventure Housing XML: wizard Title, Match, Gantt + compact header.
 * No sample insert. d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-msproject-gantt.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/msproject-gantt");
const XML = path.join(
  STORE,
  "internal/adventure-schedule/adventure-housing-baseline-20260423.xml"
);
const PRJ007 = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const DISPLAY = "Adventure Housing Development";

const result = {
  ok: false,
  health: null,
  headerBefore: null,
  headerAfter: null,
  wizardTitle: null,
  displayName: null,
  calendar: null,
  gantt: null,
  shots: {},
  errors: [],
};

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

function headerInfo() {
  return {
    code:
      document.querySelector("[data-slot='project-code']")?.textContent?.trim() ??
      null,
    name:
      document
        .querySelector("[data-slot='page-header-name']")
        ?.textContent?.trim() ?? null,
    sat:
      document.querySelector('input[aria-label="Standard Sat"]')?.checked ??
      null,
    wbsLevel2: Boolean(document.querySelector("[data-gantt-wbs-level-2]")),
    titles: [...document.querySelectorAll("button")]
      .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter((t) =>
        /Contract Award|Preliminaries|Construction Activities|Phased Hand/.test(
          t
        )
      )
      .slice(0, 12),
  };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

try {
  fs.mkdirSync(OUT, { recursive: true });
  if (!fs.existsSync(XML)) throw new Error(`missing XML: ${XML}`);
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());

  await login(page);
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await page.goto(`${BASE}/projects/${PRJ007}/schedule`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "Import schedule" }).waitFor({
    timeout: 20000,
  });
  result.headerBefore = await page.evaluate(headerInfo);
  await page.screenshot({
    path: path.join(OUT, "before-header.png"),
    fullPage: false,
  });
  result.shots.before = path.join(OUT, "before-header.png");

  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.waitFor({ timeout: 10000 });
  await wizard.locator('input[type="file"]').setInputFiles(XML);

  const progress = page.locator("[data-import-progress]");
  await progress.waitFor({ timeout: 15000 }).catch(() => null);
  if (await progress.count()) {
    await page.screenshot({
      path: path.join(OUT, "import-progress.png"),
      fullPage: false,
    });
    result.shots.progress = path.join(OUT, "import-progress.png");
  }
  await wizard.getByRole("button", { name: "Next" }).waitFor({
    state: "visible",
    timeout: 120000,
  });
  result.wizardTitle = await wizard
    .locator("[data-slot='dialog-title']")
    .textContent();
  result.displayName = await wizard.getAttribute("data-msp-display-name");
  if (result.displayName !== DISPLAY) {
    throw new Error(`wizard display name ${result.displayName} != ${DISPLAY}`);
  }
  if (/Imported schedule|\.xml/i.test(result.wizardTitle ?? "")) {
    throw new Error(`wizard title used stub: ${result.wizardTitle}`);
  }
  await page.screenshot({
    path: path.join(OUT, "wizard-mapping.png"),
    fullPage: false,
  });
  result.shots.mapping = path.join(OUT, "wizard-mapping.png");

  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.locator("[data-msp-preview]").waitFor({ timeout: 15000 });
  await wizard.getByRole("radio", { name: /^match/i }).check();
  await page.screenshot({
    path: path.join(OUT, "wizard-preview.png"),
    fullPage: false,
  });
  result.shots.preview = path.join(OUT, "wizard-preview.png");

  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Import" }).click();
  await progress.waitFor({ timeout: 15000 }).catch(() => null);
  await wizard.waitFor({ state: "hidden", timeout: 180000 });
  await page.waitForFunction(
    (want) =>
      document
        .querySelector("[data-slot='page-header-name']")
        ?.textContent?.trim() === want,
    DISPLAY,
    { timeout: 90000 }
  );
  await page
    .getByRole("button", { name: /Contract Award/i })
    .first()
    .waitFor({ timeout: 60000 });

  result.headerAfter = await page.evaluate(headerInfo);
  if (result.headerAfter.name !== DISPLAY) {
    throw new Error(`compact header ${result.headerAfter.name} != ${DISPLAY}`);
  }
  result.calendar = result.headerAfter.sat;
  result.gantt = result.headerAfter.titles;
  await page.screenshot({
    path: path.join(OUT, "gantt-level2.png"),
    fullPage: false,
  });
  result.shots.gantt = path.join(OUT, "gantt-level2.png");

  const expandPrelim = page.getByRole("button", {
    name: /Expand Preliminaries/i,
  });
  if (await expandPrelim.count()) await expandPrelim.click();
  const siteSetup = page.getByRole("button", {
    name: /Site Set up Zone A/i,
  });
  if (await siteSetup.count()) {
    await siteSetup.first().click();
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(OUT, "gantt-selected-links.png"),
      fullPage: false,
    });
    result.shots.links = path.join(OUT, "gantt-selected-links.png");
  }

  result.ok = true;
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await page.screenshot({
      path: path.join(OUT, "error.png"),
      fullPage: false,
    });
    result.shots.error = path.join(OUT, "error.png");
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
