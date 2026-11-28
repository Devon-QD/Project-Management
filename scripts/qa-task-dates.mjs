/**
 * Task dates / baseline / overdue QA on a running server (d3serv admin + MFA).
 *   BASE=http://127.0.0.1:3000 OUT=/tmp/qa-task-dates node scripts/qa-task-dates.mjs
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const base = process.env.BASE ?? "http://127.0.0.1:3000";
const out = process.env.OUT ?? "/tmp/qa-task-dates";
const DEMO = "00000000-0000-4000-8000-000000000501";
const TASK = process.env.TASK ?? "Structural works";
mkdirSync(out, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1500, height: 900 },
  timezoneId: "America/Port_of_Spain",
});
const page = await ctx.newPage();
try {
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 20000 });
  await page.getByLabel(/Authenticator code|code/i).fill("123456");
  await page.getByRole("button", { name: "Verify" }).click();
  await page.getByRole("heading", { name: "Portfolio" }).waitFor({ timeout: 30000 });
  check("login + MFA", true);

  const tile = page.getByRole("link", { name: /overdue tasks/i });
  check("portfolio overdue tile", (await tile.count()) === 1, await tile.innerText().catch(() => ""));

  await page.goto(`${base}/projects/${DEMO}/tasks?due=overdue`, { waitUntil: "domcontentloaded" });
  await page.locator("table tbody tr").first().waitFor({ timeout: 20000 });
  const badges = await page.locator("table [data-due-state]").count();
  check("overdue filter shows rows", badges > 0, `${badges} rows`);

  const row = page.locator("table tbody tr", { hasText: TASK }).first();
  if (process.env.SKIP_EDIT) {
    const v = await row.locator("td").nth(5).innerText();
    check("existing slip visible", /^\+\d+d$/.test(v.trim()), v);
    await page.screenshot({ path: join(out, "task-overdue.png") });
  } else {
  const dueBefore = await row.locator("td").nth(3).innerText();
  await row.getByRole("button", { name: "Edit" }).click();
  const dueInput = row.getByLabel("Due date");
  const cur = await dueInput.inputValue();
  const d = new Date(`${cur}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 9);
  const next = d.toISOString().slice(0, 10);
  await dueInput.fill(next);
  const reason = row.getByLabel("Reason for date change");
  check("reason prompt appears for dated task", await reason.isVisible());
  await row.getByRole("button", { name: "Save dates" }).click();
  check(
    "save blocked without reason",
    await row.getByRole("alert").isVisible(),
    await row.getByRole("alert").innerText().catch(() => "")
  );
  await reason.fill("QA: steel delivery slipped (verification)");
  await row.getByRole("button", { name: "Save dates" }).click();
  await page.getByText(`Updated dates for ${TASK}`).waitFor({ timeout: 15000 });
  const varText = await row.locator("td").nth(5).innerText();
  check("variance shows slip", /^\+\d+d$/.test(varText.trim()), `${dueBefore} → ${next}, var ${varText}`);

  await page.screenshot({ path: join(out, "task-overdue.png") });

  await row.getByRole("link", { name: TASK }).click();
  const hist = page.getByText("Date history");
  await hist.waitFor({ timeout: 15000 });
  check(
    "drawer shows date history with reason",
    await page.getByText("“QA: steel delivery slipped (verification)”").first().isVisible()
  );
  await page.locator("div.fixed.inset-y-0.right-0").first().screenshot({ path: join(out, "drawer.png") });
  }

  await page.goto(`${base}/projects/${DEMO}/schedule`, { waitUntil: "domcontentloaded" });
  await page.getByText("+9d slip").first().waitFor({ timeout: 20000 }).catch(() => {});
  check("gantt shows slip label", (await page.getByText(/\+\d+d slip/).count()) > 0);
  check("gantt shows overdue badge", (await page.locator("[data-due-state]").count()) > 0);
  await page.screenshot({ path: join(out, "gantt.png") });

  await page.goto(`${base}/my-work?due=overdue`, { waitUntil: "domcontentloaded" });
  check("my-work overdue filter", (await page.locator("li[data-due-state]").count()) > 0);

  const res = await page.request.get(`${base}/api/notifications?limit=50`);
  console.log("notifications status", res.status());
} catch (err) {
  check("script", false, String(err).slice(0, 300));
  await page.screenshot({ path: join(out, "error.png") }).catch(() => {});
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
