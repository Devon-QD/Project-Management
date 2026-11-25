/**
 * PM-154 edge: budget after CO, inspection→punch, trash/restore, blank scoping.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const DEMO = "00000000-0000-4000-8000-000000000501";
const BLANK = "00000000-0000-4000-8000-000000000502";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const out = { ok: false, stamp: null, checks: {}, errors: [] };

function parseMoney(text, label) {
  const re = new RegExp(`${label}\\s*TT\\$([\\d,]+(?:\\.\\d+)?)`, "i");
  const m = text.match(re);
  if (!m) return null;
  return Number(m[1].replace(/,/g, ""));
}

try {
  const probe = await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  out.stamp = probe?.headers()?.["x-pm-tu-build"] ?? null;
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });

  await page.goto(`${BASE}/projects/${DEMO}/budget`, { waitUntil: "networkidle" });
  const beforeText = await page.locator("main").innerText();
  const revisedBefore = parseMoney(beforeText, "Revised");
  out.checks.revisedBefore = revisedBefore;

  await page.goto(`${BASE}/projects/${DEMO}/control`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^changes$/i }).click();
  const coTitle = `Edge CO ${stamp}`;
  const amount = 4321;
  await page.getByPlaceholder("Title").fill(coTitle);
  await page.getByPlaceholder("TT$").fill(String(amount));
  await page.getByRole("button", { name: /^Create CO$/i }).click();
  await page.getByText(new RegExp(coTitle)).waitFor({ timeout: 10000 });
  await page
    .locator("li", { hasText: coTitle })
    .getByRole("button", { name: /Approve → budget/i })
    .click();
  await page.getByText(new RegExp(`${coTitle}.*executed`)).waitFor({ timeout: 10000 });
  out.checks.coExecuted = true;

  await page.goto(`${BASE}/projects/${DEMO}/budget`, { waitUntil: "networkidle" });
  const afterText = await page.locator("main").innerText();
  const revisedAfter = parseMoney(afterText, "Revised");
  out.checks.revisedAfter = revisedAfter;
  out.checks.budgetDeltaOk =
    revisedBefore != null &&
    revisedAfter != null &&
    Math.abs(revisedAfter - revisedBefore - amount) < 0.01;

  // Inspection fail → punch
  await page.goto(`${BASE}/projects/${DEMO}/control`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^inspections$/i }).click();
  const inspTitle = `Fail insp ${stamp}`;
  await page.getByPlaceholder("Inspection").fill(inspTitle);
  await page.locator('select[name="result"]').selectOption("fail");
  await page.getByRole("button", { name: /^Log$/i }).click();
  await page.getByText(inspTitle).waitFor({ timeout: 10000 });
  out.checks.inspectionRecorded = true;
  await page.getByRole("button", { name: /^punch$/i }).click();
  out.checks.punchFromFail =
    (await page.getByText(new RegExp(`QA fail: ${inspTitle}`, "i")).count()) > 0;

  // Trash + restore RFI
  await page.getByRole("button", { name: /^rfis$/i }).click();
  const trashSubject = `Trash me ${stamp}`;
  await page.getByPlaceholder("Subject").fill(trashSubject);
  await page.getByPlaceholder("Question").fill("temp");
  await page.getByRole("button", { name: /^Create RFI$/i }).click();
  await page.getByText(trashSubject).waitFor({ timeout: 10000 });
  await page
    .locator("li", { hasText: trashSubject })
    .getByRole("button", { name: /^Trash$/i })
    .click();
  await page.waitForTimeout(600);
  out.checks.rfiGoneAfterTrash =
    (await page.getByText(trashSubject).count()) === 0;
  await page.locator("nav").getByRole("button", { name: "trash", exact: true }).click();
  const restoreBtn = page.getByRole("button", { name: /Restore/i }).first();
  out.checks.trashHasRestore = (await restoreBtn.count()) > 0;
  if (out.checks.trashHasRestore) {
    await restoreBtn.click();
    await page.waitForTimeout(600);
    await page.locator("nav").getByRole("button", { name: "rfis", exact: true }).click();
    out.checks.rfiRestored = (await page.getByText(trashSubject).count()) > 0;
  } else {
    out.checks.rfiRestored = false;
    out.errors.push("no Restore button in trash");
  }

  // Blank project scoping
  await page.goto(`${BASE}/projects/${BLANK}/control`, { waitUntil: "networkidle" });
  const blankBroke = await page
    .getByText(/Something broke|Application error/i)
    .count();
  const blank404 = await page.getByText(/Not Found|404/i).count();
  out.checks.blankControlOk =
    blankBroke === 0 &&
    blank404 === 0 &&
    (await page.getByRole("heading", { name: /Field control/i }).count()) > 0;
  if (out.checks.blankControlOk) {
    const blankSubject = `Blank RFI ${stamp}`;
    await page.getByPlaceholder("Subject").fill(blankSubject);
    await page.getByPlaceholder("Question").fill("scoped?");
    await page.getByRole("button", { name: /^Create RFI$/i }).click();
    await page.waitForTimeout(900);
    out.checks.blankCreateShowsOnBlank =
      (await page.getByText(blankSubject).count()) > 0;
    await page.goto(`${BASE}/projects/${DEMO}/control`, { waitUntil: "networkidle" });
    out.checks.blankCreateLeakedToDemo =
      (await page.getByText(blankSubject).count()) > 0;
    out.checks.projectScoped =
      out.checks.blankCreateShowsOnBlank === true &&
      out.checks.blankCreateLeakedToDemo !== true;
  }

  out.ok =
    out.checks.coExecuted === true &&
    out.checks.budgetDeltaOk === true &&
    out.checks.punchFromFail === true &&
    out.checks.rfiGoneAfterTrash === true &&
    out.checks.rfiRestored === true &&
    out.checks.projectScoped === true &&
    out.errors.length === 0;
} catch (e) {
  out.errors.push(String(e?.message || e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
