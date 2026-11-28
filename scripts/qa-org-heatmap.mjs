/**
 * Live org/project overallocation heatmap (display only, not levelling).
 * No sample insert. d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-org-heatmap.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/score-lift");
const PRJ007 = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const MASTER = "63bbca63-2051-4d94-b40f-4bfaa6b8b664";

const result = {
  ok: false,
  health: null,
  project: {},
  master: {},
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

  await page.goto(`${BASE}/projects/${PRJ007}/schedule`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("[data-overalloc-heatmap]").waitFor({ timeout: 60000 });
  const heat = page.locator("[data-overalloc-heatmap]");
  await heat.scrollIntoViewIfNeeded();
  result.project.text = (await heat.innerText()).slice(0, 400);
  result.project.hasProgress = (await heat.locator("[role='progressbar']").count()) > 0;
  check("project heatmap caption", /not levelling/i.test(result.project.text));
  await page.screenshot({
    path: path.join(OUT, "heatmap-project.png"),
    fullPage: false,
  });

  await page.goto(`${BASE}/masters/${MASTER}`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("[data-overalloc-heatmap]").first().waitFor({ timeout: 60000 });
  const org = page.locator("[data-overalloc-heatmap]").first();
  await org.scrollIntoViewIfNeeded();
  result.master.org = await org.getAttribute("data-overalloc-org");
  result.master.text = (await org.innerText()).slice(0, 400);
  check("master org heatmap", result.master.org === "1", result.master.text);
  check("master caption", /not levelling/i.test(result.master.text));
  await page.screenshot({
    path: path.join(OUT, "heatmap-master.png"),
    fullPage: false,
  });

  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "heatmap-qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
