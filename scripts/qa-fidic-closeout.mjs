/**
 * Live FIDIC close-out on Mark complete: gate + preview.
 * Does not mark CHAG-01 complete. Does not insert sample rows.
 *   node scripts/qa-fidic-closeout.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/score-lift");
const CHAG = "00000000-0000-4000-8000-000000000501";

const result = {
  ok: false,
  health: null,
  preview: {},
  gate: {},
  sql: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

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

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const page = await context.newPage();

try {
  fs.mkdirSync(OUT, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page);
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await page.goto(`${BASE}/projects/${CHAG}/settings`, {
    waitUntil: "domcontentloaded",
  });
  const main = page.locator("#main-content");
  const zone = main.getByTestId("project-complete-zone");
  await zone.waitFor({ timeout: 60000 });
  await zone.scrollIntoViewIfNeeded();
  const preview = zone.getByTestId("fidic-closeout-preview").first();
  await preview.waitFor({ state: "attached", timeout: 20000 });
  await zone.getByTestId("complete-incomplete-tasks").first().waitFor({
    state: "attached",
    timeout: 15000,
  });
  result.preview.text = (await preview.innerText()).trim();
  result.preview.incomplete = (
    await zone.getByTestId("complete-incomplete-count").first().innerText()
  ).trim();
  check(
    "preview names Taking-Over",
    /Taking-Over/i.test(result.preview.text)
  );
  check("gate lists incomplete tasks", /remaining/i.test(result.preview.incomplete));

  await zone.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(OUT, "fidic-closeout-preview.png"),
    fullPage: false,
  });

  await main.getByTestId("mark-project-complete").first().click();
  await page.getByRole("button", { name: "Mark complete" }).last().click();
  await page.getByTestId("complete-project-error").first().waitFor({ timeout: 15000 });
  result.gate.error = (
    await page.getByTestId("complete-project-error").first().innerText()
  ).trim();
  check("refused complete", /not complete/i.test(result.gate.error));
  await page.screenshot({
    path: path.join(OUT, "fidic-closeout-gate.png"),
    fullPage: false,
  });

  await page.goto(`${BASE}/projects/${CHAG}/taking-over`, {
    waitUntil: "domcontentloaded",
  });
  const toc = page
    .locator("#main-content [data-slot='fidic-phase3-completion']")
    .first();
  await toc.waitFor({ state: "attached", timeout: 30000 });
  result.takingOver = (await toc.innerText()).slice(0, 400);
  check(
    "no DNP until TOC",
    /No DNP until a TOC is issued/i.test(result.takingOver)
  );
  await page.screenshot({
    path: path.join(OUT, "fidic-taking-over.png"),
    fullPage: false,
  });

  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "fidic-closeout-qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
