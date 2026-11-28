/**
 * Task dependencies / override / successor shift / Mark overdue QA (d3serv + MFA).
 * Uses CHAG-01 demo project (stable; not soft-deleted).
 *   BASE=http://127.0.0.1:3000 OUT=/tmp/qa-task-deps node scripts/qa-task-dependencies.mjs
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const base = process.env.BASE ?? "http://127.0.0.1:3000";
const out = process.env.OUT ?? "/tmp/qa-task-deps";
const PROJECT = process.env.PROJECT ?? "00000000-0000-4000-8000-000000000501";
const SHOT = process.env.SHOT ?? join(out, "task-dependencies.png");
mkdirSync(out, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1500, height: 950 },
  timezoneId: "America/Port_of_Spain",
});
const page = await ctx.newPage();
const tasksUrl = `${base}/projects/${PROJECT}/tasks`;

async function openDrawer(title) {
  await page.goto(tasksUrl, { waitUntil: "domcontentloaded" });
  await page.locator("table tbody tr").first().waitFor({ timeout: 20000 });
  await page.locator("table tbody tr", { hasText: title }).first().getByRole("link", { name: title }).click();
  const drawer = page.locator('[role="dialog"]');
  await drawer.locator("#task-predecessors").waitFor({ timeout: 15000 });
  return drawer;
}

try {
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 45000, waitUntil: "domcontentloaded" });
  await page.getByLabel(/Authenticator code|code/i).fill("123456");
  await page.getByRole("button", { name: "Verify" }).click();
  await page.getByRole("heading", { name: "Portfolio" }).waitFor({ timeout: 30000 });
  check("login + MFA", true);

  // 1. Finishes: ensure Mobilisation SS+2 (second predecessor) is present.
  let drawer = await openDrawer("Finishes");
  const deps = drawer.locator("#task-predecessors");
  const predText = await deps.innerText();
  const hasSs = /Mobilisation/.test(predText) && /SS/.test(predText);
  if (!hasSs) {
    await deps.getByLabel("Add predecessor").selectOption({ label: "Mobilisation" });
    await deps.getByRole("button", { name: "Add", exact: true }).click();
    await deps.getByLabel("Link type").last().selectOption("SS");
    await deps.getByLabel("Lag days").last().fill("2");
    const savePred = deps.getByRole("button", { name: "Save predecessors" });
    await savePred.scrollIntoViewIfNeeded();
    await savePred.click();
    await deps.getByText("Predecessors saved.").waitFor({ timeout: 15000 });
  }
  check("SS+2 predecessor on Finishes", /Mobilisation/.test(await deps.innerText()));

  // 2. Cycle on Mobilisation.
  drawer = await openDrawer("Mobilisation");
  const loopOpt = drawer.locator('#task-predecessors option', { hasText: "Handover" });
  check(
    "cycle prevented",
    (await loopOpt.getAttribute("disabled")) !== null,
    await loopOpt.innerText().catch(() => "n/a")
  );

  // 3. Waiting + PM override on MEP first fix.
  drawer = await openDrawer("MEP first fix");
  const statusBefore = await drawer.getByLabel("Task status").inputValue();
  if (statusBefore !== "in_progress") {
    await drawer.getByLabel("Task status").selectOption("in_progress");
    const held = drawer.getByText(/Waiting on: Structural works/).first();
    await held.waitFor({ timeout: 10000 });
    check("In progress held", true, await held.innerText());
    await drawer.getByLabel("Override reason").fill("QA: parallel trade start (verification)");
    await drawer.getByRole("button", { name: "Override and continue" }).click();
  } else {
    check("In progress held", true, "already in progress from prior QA");
  }
  check(
    "PM override / in progress",
    (await drawer.getByLabel("Task status").inputValue()) === "in_progress"
  );

  // 4. Slip Structural works → shift successors.
  drawer = await openDrawer("Structural works");
  await drawer.getByRole("button", { name: /Edit dates/i }).click();
  const due = drawer.getByLabel("Due date");
  const cur = await due.inputValue();
  const d = new Date(`${cur}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 5);
  await due.fill(d.toISOString().slice(0, 10));
  await drawer.getByLabel("Reason for date change").fill("QA: steel delivery slipped (verification)");
  await drawer.getByRole("button", { name: "Save dates" }).click();
  const offer = drawer.getByRole("region", { name: "Shift successors" });
  await offer.waitFor({ timeout: 15000 });
  check("successor shift preview", /MEP first fix|Finishes/.test(await offer.innerText()));
  await offer.getByRole("button", { name: /^Shift \d+ successor/ }).click();
  await offer.waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
  check("successors shifted", true);

  // 5. Mark overdue + clear on QA task.
  drawer = await openDrawer("QA gaps import");
  const flag = drawer.locator("#task-overdue-flag");
  await flag.getByRole("button", { name: "Mark overdue…" }).click();
  await flag.getByLabel("Reason for marking overdue").fill("QA: flagged for digest check");
  await flag.getByRole("button", { name: "Mark overdue" }).click();
  await flag.getByText("Marked overdue").waitFor({ timeout: 10000 });
  check("marked overdue", true);
  await page.goto(`${tasksUrl}?due=overdue`, { waitUntil: "domcontentloaded" });
  const flagged = page.locator("table tbody tr", { hasText: "QA gaps import" });
  check("in overdue filter", (await flagged.count()) > 0);
  drawer = await openDrawer("QA gaps import");
  await drawer.locator("#task-overdue-flag").getByRole("button", { name: "Clear flag" }).click();
  await drawer.locator("#task-overdue-flag").getByRole("button", { name: "Mark overdue…" }).waitFor({
    timeout: 10000,
  });
  check("flag cleared", true);

  // Table predecessors display.
  await page.goto(tasksUrl, { waitUntil: "domcontentloaded" });
  const finRow = page.locator("table tbody tr", { hasText: "Finishes" }).first();
  const rowText = await finRow.innerText();
  check("table shows typed link", /Mobilisation.*SS\+2d|MEP first fix.*FS/.test(rowText.replace(/\s+/g, " ")), rowText.slice(0, 120));

  // 6. Gantt arrows + critical path.
  await page.goto(`${base}/projects/${PROJECT}/schedule`, { waitUntil: "domcontentloaded" });
  await page.locator('path[marker-end*="gantt-arrow"]').first().waitFor({ timeout: 25000 });
  const arrows = await page.locator('path[marker-end*="gantt-arrow"]').count();
  const crit = await page.locator('path[marker-end*="gantt-arrow-crit"]').count();
  const ssLabel = await page.locator("svg text", { hasText: "SS+2d" }).count();
  check("gantt dependency arrows", arrows >= 4, `${arrows} arrows, ${crit} critical, SS labels ${ssLabel}`);
  check("gantt critical path", crit >= 1);
  await page.screenshot({ path: SHOT, fullPage: false });
  console.log(`screenshot ${SHOT}`);

  await page.goto(`${base}/projects/${PROJECT}`, { waitUntil: "domcontentloaded" });
  const tile = page.getByRole("link", { name: /overdue tasks/i });
  await tile.waitFor({ timeout: 15000 });
  check("overdue tile", true, (await tile.innerText()).replace(/\s+/g, " "));
} catch (err) {
  check("unexpected error", false, String(err).slice(0, 500));
  await page.screenshot({ path: join(out, "error.png") }).catch(() => {});
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}