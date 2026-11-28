/**
 * Native .mpp via Java MPXJ sidecar → existing import wizard (d3serv).
 *   node scripts/qa-mpp-sidecar.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/mpp-sidecar.png"
);
const OUT = process.env.MPP_SIDECAR_SHOT ?? STORE_MEDIA;
const DEMO = "00000000-0000-4000-8000-000000000501";
const MPP = path.join(process.cwd(), "fixtures/schedule/mpp9task.mpp");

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

function check(results, name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: "dark",
  timezoneId: "America/Port_of_Spain",
});
await context.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
});
const page = await context.newPage();
const results = [];

try {
  if (!fs.existsSync(MPP)) throw new Error(`missing fixture ${MPP}`);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/projects/${DEMO}/schedule`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("heading", { name: /Schedule/ }).waitFor({ timeout: 20000 });
  check(results, "schedule page", true);

  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.waitFor({ timeout: 10000 });
  await wizard.locator('input[type="file"]').setInputFiles(MPP);
  await wizard.locator("[data-msp-mapping]").waitFor({ timeout: 25000 });
  check(
    results,
    "mapping shows mpp",
    (await wizard.getByText(/mpp9task\.mpp/i).count()) > 0 &&
      (await wizard.getByText("(mpp)").count()) > 0
  );

  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.locator("[data-msp-preview]").waitFor({ timeout: 10000 });
  check(results, "preview Task #1", (await wizard.getByText("Task #1").count()) > 0);
  check(
    results,
    "recomputed native_mpp",
    (await wizard.getByText(/native_mpp/i).count()) > 0
  );

  await page.screenshot({ path: OUT, fullPage: false });
  check(results, "screenshot", fs.existsSync(OUT), OUT);

  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.locator("[data-msp-summary]").waitFor({ timeout: 8000 });
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Import" }).click();
  await page.getByText(/Imported \d+ tasks/i).waitFor({ timeout: 20000 });
  const imported = page.getByRole("button", { name: /Task #1/ }).first();
  await imported.waitFor({ timeout: 20000 });
  check(results, "gantt shows Task #1", (await imported.count()) > 0);

  const undo = page.locator("[data-msp-undo]");
  if (await undo.count()) {
    await undo.click();
    await page.getByText(/Undid import/i).waitFor({ timeout: 15000 });
    check(results, "undo last import", true);
  }
} catch (err) {
  check(results, "run", false, String(err));
  await page.screenshot({ path: OUT.replace(/\.png$/, "-error.png"), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ ok: failed.length === 0, out: OUT, failed: failed.length, results }, null, 2));
process.exit(failed.length ? 1 : 0);
