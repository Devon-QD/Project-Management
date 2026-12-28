/**
 * Calendar working times (release H):
 * - a project with no calendar gets one from Set working times (Office 8–5);
 * - presets fill the week, a shift past midnight is split onto the next day;
 * - a half-day Friday and a half-day Wednesday (an exception with its own
 *   hours) are saved, and hours per day stays 8;
 * - a crew on a Monday-to-Friday task gets 8 + 8 + 4 + 8 + 4 = 32 h, Task
 *   usage shows 4 h on the short days and costs them at 4 h;
 * - the Gantt's Day zoom hatches the short days.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/working-times.spec.ts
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

async function openResources(page: Page) {
  await expect(async () => {
    await pressTool(page, "schedule-resources-open");
    await expect(page.getByTestId("resources-drawer")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  return page.getByTestId("resources-drawer");
}

test("working times: presets, night shift, a half-day Friday, hours and the Day zoom", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `WT${Date.now().toString().slice(-6)}`;
  const pour = `${stamp} Pour walls`;
  const crew = `${stamp} Crew`;
  const mon = mondayAhead();
  const wed = iso(mon, 2);
  const fri = iso(mon, 4);

  // One Monday-to-Friday task from a CSV import: the project has no calendar.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(["ID,Name,WBS,Start,Finish,%,Predecessors", `1,${pour},1,${iso(mon)},${fri},0,`].join("\n")),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // ---- Set working times: the project's calendar starts as Office 8–5 with lunch.
  let drawer = await openResources(page);
  await expect(drawer).toContainText("No calendar imported");
  await drawer.getByTestId("calendar-create").click();
  const editor = drawer.getByRole("region", { name: /^Working times: / });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(editor.getByLabel("Mon shift 1 from")).toHaveValue("08:00");
  await expect(editor.getByLabel("Mon shift 2 to")).toHaveValue("17:00");
  await expect(editor.getByTestId("calendar-day-hours-1")).toHaveText("8 h");
  await expect(editor.getByTestId("calendar-day-hours-0")).toHaveText("Day off");

  // Presets fill the week.
  await editor.getByRole("button", { name: "Site 7–4" }).click();
  await expect(editor.getByLabel("Mon shift 1 from")).toHaveValue("07:00");
  await expect(editor.getByLabel("Mon shift 2 to")).toHaveValue("16:00");
  await editor.getByRole("button", { name: "Two shifts" }).click();
  await expect(editor.getByTestId("calendar-day-hours-3")).toHaveText("16 h");
  await expect(editor.getByTestId("calendar-times-hpd")).toContainText("16 h a day");

  // A Saturday night shift, 22:00 to 06:00, is split at midnight: 2 h Saturday, 6 h Sunday.
  await editor.getByRole("button", { name: "Add a shift on Sat" }).click();
  await editor.getByLabel("Sat shift 1 from").fill("22:00");
  await editor.getByLabel("Sat shift 1 to").fill("06:00");
  await expect(editor.getByTestId("calendar-day-hours-6")).toContainText("2 h");
  await expect(editor.getByTestId("calendar-day-hours-0")).toContainText("6 h");
  await page.screenshot({ path: "test-results/working-times-1-night-shift.png" });

  // Back to the office week, with a half-day Friday and a half-day Wednesday (a dated exception).
  await editor.getByRole("button", { name: "Office 8–5 with lunch" }).click();
  await expect(editor.getByTestId("calendar-day-hours-6")).toHaveText("Day off");
  await editor.getByRole("button", { name: "Remove Fri shift 2" }).click();
  await expect(editor.getByTestId("calendar-day-hours-5")).toContainText("4 h");
  await expect(editor.getByTestId("calendar-day-hours-5")).toContainText("short day");
  await expect(editor.getByTestId("calendar-times-hpd")).toContainText("8 h a day");
  await editor.getByLabel("Date of the holiday or special day").fill(wed);
  await editor.getByLabel("Name of the holiday or special day").fill("Site meeting");
  await editor.getByLabel("Worked or not").selectOption("working");
  await editor.getByRole("button", { name: "Add day" }).click();
  await editor.getByRole("button", { name: `Add a shift on ${wed}` }).click();
  await editor.getByLabel(`${wed} shift 1 to`).fill("12:00");
  await page.screenshot({ path: "test-results/working-times-2-editor.png" });
  await editor.getByTestId("calendar-times-save").click();
  await expect(editor).toBeHidden({ timeout: 30_000 });
  await expect(drawer.getByTestId("calendar-times-summary")).toHaveText(
    "Mon–Thu 08:00–12:00, 13:00–17:00 · Fri 08:00–12:00"
  );
  await expect(drawer).toContainText("8h/day");
  await expect(drawer).toContainText("1 holiday/exception day(s)");

  // A crew at TT$100/h.
  await drawer.getByTestId("resource-add").click();
  const form = drawer.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(crew);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await drawer.getByRole("button", { name: `Edit ${crew}` }).click();
  const edit = drawer.locator('[data-testid^="resource-form-"]').first();
  await edit.getByLabel("Standard rate").fill("100");
  await edit.getByRole("button", { name: "Save resource" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  // ---- The crew on the task: 8 + 8 + 4 (Wednesday) + 8 + 4 (Friday) = 32 h, not 40.
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: pour }).first().getAttribute("href");
  await page.goto(href!);
  const resEditor = page.getByRole("dialog", { name: pour }).getByTestId("task-resources-editor");
  await expect(resEditor).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await resEditor.getByLabel("Add a resource").selectOption({ label: crew });
    await expect(resEditor.locator("tr", { hasText: crew })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(resEditor.getByTestId("assignment-total-hours")).toHaveValue("32");
  await expect(resEditor.getByTestId("effort-working-times")).toContainText("Hours follow the working times of Standard");
  await expect(resEditor.getByTestId("effort-duration")).toHaveValue("5");
  await page.screenshot({ path: "test-results/working-times-3-task-hours.png" });
  await resEditor.getByTestId("effort-save").click();
  await expect(resEditor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });

  // ---- Task usage by day: 4 h on the short days, costed at 4 h.
  await page.goto(`/projects/${projectId}/schedule`);
  await expect(async () => {
    await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Day" }).click();
    await pressDisplay(page, "gantt-usage-task");
    await expect(page.getByTestId("usage-grid")).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const grid = page.getByTestId("usage-grid");
  await expect(grid).toHaveAttribute("data-usage-grain", "day");
  const row = grid.locator('[data-testid^="usage-row-a:"]', { hasText: crew });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const rowId = (await row.getAttribute("data-testid"))!.replace("usage-row-", "");
  const assignmentId = rowId.slice(2);
  const hoursOn = (date: string) => num(grid.getByTestId(`usage-cell-${rowId}-${date}`), "data-hours");
  expect(await hoursOn(iso(mon))).toBe(8);
  expect(await hoursOn(iso(mon, 1))).toBe(8);
  expect(await hoursOn(wed)).toBe(4);
  expect(await hoursOn(iso(mon, 3))).toBe(8);
  expect(await hoursOn(fri)).toBe(4);
  expect(await num(grid.getByTestId(`usage-work-${assignmentId}`), "data-hours")).toBe(32);
  expect(await num(grid.getByTestId(`usage-cost-${assignmentId}`), "data-cost")).toBeCloseTo(3200, 2);
  await page.screenshot({ path: "test-results/working-times-4-usage.png" });

  // ---- The Gantt's Day zoom hatches the short days and says their hours.
  await pressDisplay(page, "gantt-usage-gantt");
  await expect(grid).toBeHidden({ timeout: 10_000 });
  const shortFri = page.locator(`[data-short-day="${fri}"]`);
  await expect(shortFri).toHaveCount(1, { timeout: 30_000 });
  await expect(shortFri).toHaveAttribute("data-short-hours", "4");
  await expect(page.locator(`[data-short-day="${wed}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-short-day="${iso(mon, 3)}"]`)).toHaveCount(0);
  await expect(page.locator(`[title$="4 h of 8 h (short working day)"]`).first()).toBeAttached();
  // The key is a popover under the chart since 1.56.0.
  await page.getByRole("button", { name: "Key and help" }).click();
  await expect(page.getByText("Short working day")).toBeVisible();
  await page.keyboard.press("Escape");
  await bar(page, pour).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/working-times-5-day-zoom.png" });

  // The calendar survives a reload with its hours.
  await page.reload();
  drawer = await openResources(page);
  await expect(drawer.getByTestId("calendar-times-summary")).toHaveText(
    "Mon–Thu 08:00–12:00, 13:00–17:00 · Fri 08:00–12:00"
  );
});

function bar(page: Page, title: string): Locator {
  return page.locator(`[role="button"][aria-label^="${title}:"]`).first();
}
