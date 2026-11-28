/** Generate CHAG-01 report, assert FIDIC blocks, screenshot + print preview. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.REPORT_COVERAGE_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/report-coverage.png"
  );
const PRINT_OUT = OUT.replace(/report-coverage\.png$/, "report-coverage-print.png");

const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const NEED = [
  "contract.summary",
  "contract.payments",
  "contract.ipc",
  "contract.variations",
  "contract.eot",
  "contract.securities",
  "contract.claims",
  "schedule",
  "cost",
  "procurement",
];

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const result = { ok: false, out: OUT, print: null, blocks: [], printOk: false, runId: null };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/reports`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const generate = page.getByRole("button", { name: /generate report/i });
  await generate.waitFor({ timeout: 15000 });
  await generate.click();
  const article = page.locator('[data-slot="report-coverage"]');
  await page.locator('[data-report-block="contract.payments"]').waitFor({ timeout: 60000 });
  await article.waitFor({ timeout: 10000 });
  result.runId =
    new URL(page.url()).searchParams.get("run") ?? (await article.getAttribute("data-report-run"));
  const blocks = ((await article.getAttribute("data-report-blocks")) ?? "").split(/\s+/).filter(Boolean);
  result.blocks = blocks;
  const missing = NEED.filter((id) => !blocks.includes(id));
  if (missing.length) {
    result.error = `missing blocks: ${missing.join(", ")} (have ${blocks.join(" ")})`;
  } else {
    await page.locator('[data-report-block="contract.claims"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: OUT, fullPage: true });
    result.ok = true;
  }

  if (result.runId) {
    const printUrl = `${BASE}/print/reports/${result.runId}?paper=a4`;
    await page.goto(printUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    const printArticle = page.locator('[data-slot="report-coverage"]');
    await printArticle.waitFor({ timeout: 20000 });
    const printBlocks = ((await printArticle.getAttribute("data-report-blocks")) ?? "")
      .split(/\s+/)
      .filter(Boolean);
    result.printOk = NEED.every((id) => printBlocks.includes(id));
    result.print = printUrl;
    if (result.printOk) {
      await page.screenshot({ path: PRINT_OUT, fullPage: true });
      result.printShot = PRINT_OUT;
    } else {
      result.printMissing = NEED.filter((id) => !printBlocks.includes(id));
    }
  }
} catch (e) {
  result.error = String(e?.message ?? e);
  result.ok = false;
  result.url = page.url();
  const failShot = OUT.replace(/report-coverage\.png$/, "report-coverage-fail.png");
  try {
    await page.screenshot({ path: failShot, fullPage: true });
    result.failShot = failShot;
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok && result.printOk ? 0 : 1);
