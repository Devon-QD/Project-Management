/**
 * Overtime (release D):
 * - a crew with an overtime cap; overtime typed in Task usage's Overtime
 *   row costs 1.5 × the standard rate and shortens the task;
 * - Recover the finish asks for two working days back, puts overtime on the
 *   cheapest critical task within the daily limit, shows it on the Gantt as
 *   a what-if overlay, and Apply saves it with the reason in the task's
 *   date history.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/overtime-recover.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressDisplay, pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** A Monday at least three weeks out, clear of the year-end holidays. */
function mondayAhead(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 21);
  while (d.getUTCDay() !== 1 || (d.getUTCMonth() === 11 && d.getUTCDate() > 10) || (d.getUTCMonth() === 0 && d.getUTCDate() < 5)) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d;
}

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

const num = async (loc: Locator, attr: string) => Number(await loc.getAttribute(attr));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Bar aria-label "…, 14 Dec 2026 to 18 Dec 2026" → day numbers. */
function barDates(label: string) {
  const m = label.match(/(\d{1,2}) (\w{3}) (\d{4}) to (\d{1,2}) (\w{3}) (\d{4})/);
  if (!m) throw new Error(`no dates in "${label}"`);
  const d = (dd: string, mon: string, y: string) => Date.UTC(+y, MONTHS.indexOf(mon), +dd) / 86_400_000;
  return { start: d(m[1]!, m[2]!, m[3]!), end: d(m[4]!, m[5]!, m[6]!) };
}

function bar(page: Page, title: string): Locator {
  return page.locator(`[role="button"][aria-label^="${title}:"]`).first();
}

async function datesOf(page: Page, title: string) {
  return barDates((await bar(page, title).getAttribute("aria-label"))!);
}

async function assignCrew(page: Page, projectId: string, title: string, crew: string) {
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: title }).first().getAttribute("href");
  await page.goto(href!);
  const editor = page.getByRole("dialog", { name: title }).getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.getByLabel("Add a resource").selectOption({ label: crew });
  await expect(editor.locator("tr", { hasText: crew })).toBeVisible();
  await editor.getByTestId("effort-save").click();
  await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });
}

test("overtime in Task usage, then Recover the finish through the what-if overlay", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `OT${Date.now().toString().slice(-6)}`;
  const frame = `${stamp} Frame`;
  const fit = `${stamp} Fit out`;
  const crew = `${stamp} Crew`;
  const mon = mondayAhead();

  // Frame (two weeks) → Fit out (one week), from a CSV import.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "ID,Name,WBS,Start,Finish,%,Predecessors",
        `1,${frame},1,${iso(mon)},${iso(mon, 11)},0,`,
        `2,${fit},2,${iso(mon, 14)},${iso(mon, 18)},0,1`,
      ].join("\n")
    ),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // A crew at TT$100/h with no overtime rate (so 1.5 × = TT$150) and a 20 h/week cap.
  await expect(async () => {
    await pressTool(page, "schedule-resources-open");
    await expect(page.getByTestId("resources-drawer")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const resources = page.getByTestId("resources-drawer");
  await resources.getByTestId("resource-add").click();
  const form = resources.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(crew);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await resources.getByRole("button", { name: `Edit ${crew}` }).click();
  const edit = resources.locator('[data-testid^="resource-form-"]').first();
  await edit.getByLabel("Standard rate").fill("100");
  await edit.getByLabel("Overtime cap hours per week").fill("20");
  await edit.getByRole("button", { name: "Save resource" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await expect(resources.locator("[data-resource-row]", { hasText: crew })).toContainText("overtime cap 20 h/week");
  await page.keyboard.press("Escape");

  await assignCrew(page, projectId, frame, crew);
  await assignCrew(page, projectId, fit, crew);

  // ---- Task usage: tick Overtime and give Fit out 8 hours of it.
  await page.goto(`/projects/${projectId}/schedule`);
  await expect(async () => {
    await pressDisplay(page, "gantt-usage-task");
    await expect(page.getByTestId("usage-grid")).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Week" }).click();
  const grid = page.getByTestId("usage-grid");
  const crewRows = grid.locator('[data-testid^="usage-row-a:"]', { hasText: crew });
  await expect(crewRows).toHaveCount(2, { timeout: 30_000 });
  const fitAssignment = (await crewRows.nth(1).getAttribute("data-testid"))!.replace("usage-row-a:", "");
  const showOvertime = grid.getByTestId("usage-show-overtime");
  await expect(showOvertime).not.toBeChecked();
  await showOvertime.check();
  await expect(grid.locator('[data-testid^="usage-row-o:"]')).toHaveCount(2);

  const otInput = grid.getByTestId(`usage-overtime-input-${fitAssignment}`);
  await otInput.fill("8");
  await otInput.press("Enter");
  await expect(grid.getByTestId("usage-notice")).toContainText(`“${fit}” now finishes`, { timeout: 30_000 });
  await expect(grid.getByTestId(`usage-overtime-${fitAssignment}`)).toHaveAttribute("data-hours", "8", { timeout: 30_000 });
  // 8 h at TT$150 (1.5 × TT$100); the work stays 40 h.
  expect(await num(grid.getByTestId(`usage-overtime-cost-${fitAssignment}`), "data-cost")).toBeCloseTo(1200, 2);
  expect(await num(grid.getByTestId(`usage-work-${fitAssignment}`), "data-hours")).toBe(40);
  const otRow = grid.getByTestId(`usage-row-o:${fitAssignment}`);
  await expect(otRow.locator('[data-testid^="usage-cell-o:"][data-hours="8"]')).toHaveCount(1);
  await page.screenshot({ path: "test-results/overtime-1-usage.png" });

  // ---- Gantt: Recover the finish by two working days.
  await pressDisplay(page, "gantt-usage-gantt");
  await expect(bar(page, fit)).toBeVisible({ timeout: 30_000 });
  const frameBefore = await datesOf(page, frame);
  const fitBefore = await datesOf(page, fit);

  await pressTool(page, "gantt-recover-finish");
  const dialog = page.getByTestId("recover-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("recover-days").fill("2");
  await dialog.getByTestId("recover-run").click();
  await expect(dialog.getByTestId("recover-preview")).toBeVisible({ timeout: 30_000 });
  // Frame is cheapest per day: Fit out can't lose another day under 4 h a day.
  await expect(dialog.getByTestId("recover-summary")).toContainText("2 working days back");
  await expect(dialog.getByTestId("recover-added-cost")).toHaveText("TT$800.00");
  const changes = dialog.locator("[data-recover-task]");
  await expect(changes).toHaveCount(1);
  await expect(changes.first()).toContainText(frame);
  await expect(changes.first()).toContainText(`${crew} +16 h`);
  const frameId = (await changes.first().getAttribute("data-recover-task"))!;
  await page.screenshot({ path: "test-results/overtime-2-recover-preview.png" });

  // The plan is a what-if overlay; the stored bars have not moved.
  await dialog.getByTestId("recover-show-gantt").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId(`gantt-whatif-overlay-${frameId}`)).toBeVisible({ timeout: 20_000 });
  // The chart goes to the change, which is weeks from today.
  await expect(page.getByTestId(`gantt-whatif-overlay-${frameId}`)).toBeInViewport();
  expect(await datesOf(page, frame)).toEqual(frameBefore);
  await page.screenshot({ path: "test-results/overtime-3-overlay.png" });

  // Back to the plan, and apply.
  await pressTool(page, "gantt-recover-finish");
  await expect(dialog.getByTestId("recover-preview")).toBeVisible();
  await dialog.getByTestId("recover-apply").click();
  await expect(page.getByText(/Changed 2 tasks/)).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();

  await expect.poll(async () => (await datesOf(page, fit)).end, { timeout: 20_000 }).toBeLessThan(fitBefore.end);
  const frameAfter = await datesOf(page, frame);
  const fitAfter = await datesOf(page, fit);
  expect(frameAfter.start).toBe(frameBefore.start);
  expect(frameAfter.end).toBeLessThan(frameBefore.end);
  expect(fitAfter.start).toBeLessThan(fitBefore.start);
  expect(fitAfter.start).toBeGreaterThan(frameAfter.end);
  await expect(page.getByTestId(`gantt-whatif-overlay-${frameId}`)).toHaveCount(0);

  // Saved, with the reason in Frame's date history.
  await page.reload();
  await expect.poll(async () => (await datesOf(page, frame)).end, { timeout: 30_000 }).toBe(frameAfter.end);
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: frame }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: frame });
  await expect(
    drawer.locator("#task-schedule").getByText(/Recover the finish: Overtime \(.+ \+16 h\): 2 working days shorter, \+TT\$800\.00/)
  ).toBeVisible({ timeout: 30_000 });
  await expect(drawer.getByTestId("assignment-total-overtime")).toHaveText("16");
  await page.screenshot({ path: "test-results/overtime-4-history.png" });
});
