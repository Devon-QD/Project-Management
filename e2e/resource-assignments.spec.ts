/**
 * Resource assignment editor (effort-driven scheduling):
 * - add crews in the Resources drawer and edit one;
 * - assign them on a task in the task drawer with units and hours;
 * - "keep total hours": a second crew halves the duration, previewed first;
 * - saving moves the finish through the audited date change (date history),
 *   and a longer duration offers to shift the successor.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/resource-assignments.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Next Monday at least a week out, so the dates are in the future and start a week. */
function mondayAhead(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

/** Pour: Monday + two weeks (10 working days). Cure follows it. */
function programme(stamp: string) {
  const mon = mondayAhead();
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Pour slabs,1,${iso(mon)},${iso(mon, 11)},0,`,
    `2,${stamp} Cure,2,${iso(mon, 14)},${iso(mon, 18)},0,1`,
  ].join("\n");
}

async function addResource(drawer: Locator, name: string) {
  await drawer.getByTestId("resource-add").click();
  const form = drawer.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(name);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await expect(drawer.locator("[data-resource-row]", { hasText: name })).toBeVisible();
}

/** Type into a commit-on-blur number cell. */
async function setNumber(cell: Locator, value: string) {
  await cell.fill(value);
  await cell.press("Enter");
}

test("assign crews, keep total hours, preview and save the new finish", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await login(page);
  const stamp = `RA${Date.now().toString().slice(-6)}`;

  // A fresh two-task project from a CSV import.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(programme(stamp)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // Resources drawer: create two crews, then give one a rate.
  await pressTool(page, "schedule-resources-open");
  const resources = page.getByTestId("resources-drawer");
  await expect(resources).toBeVisible();
  await addResource(resources, `${stamp} Crew A`);
  await addResource(resources, `${stamp} Crew B`);
  await resources.getByRole("button", { name: `Edit ${stamp} Crew B` }).click();
  const edit = resources.locator('[data-testid^="resource-form-"]').first();
  await edit.getByLabel("Standard rate").fill("85");
  await edit.getByRole("button", { name: "Save resource" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await expect(resources.locator("[data-resource-row]", { hasText: `${stamp} Crew B` })).toContainText("85.00/h");
  await page.screenshot({ path: "test-results/resource-assignments-1-resources.png" });
  await page.keyboard.press("Escape");

  // Task drawer: assign Crew A at 100% (keep duration, the default).
  // The title link carries ?task=…; open it directly (the table can squeeze
  // the title column to nothing on narrower screens).
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: `${stamp} Pour slabs` }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: `${stamp} Pour slabs` });
  const editor = drawer.getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.getByLabel("Add a resource").selectOption({ label: `${stamp} Crew A` });
  const rowA = editor.locator("tr", { hasText: `${stamp} Crew A` });
  // Two weeks is 10 working days, fewer if a public holiday falls in it.
  const days = Number(await editor.getByTestId("effort-duration").inputValue());
  expect(days).toBeGreaterThanOrEqual(8);
  await expect(rowA.getByLabel(/^Units %/)).toHaveValue("100");
  await expect(rowA.getByLabel(/^Hours/)).toHaveValue(String(days * 8));
  await editor.getByTestId("effort-save").click();
  await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });

  // Keep total hours, add Crew B: the preview halves the duration first.
  await editor.getByText("Total hours", { exact: true }).click();
  await editor.getByLabel("Add a resource").selectOption({ label: `${stamp} Crew B` });
  const preview = editor.getByTestId("effort-preview");
  const half = Math.ceil(days / 2);
  await expect(preview).toContainText(`${days} working days → ${half} working days`);
  await expect(preview.getByTestId("effort-preview-finish")).toBeVisible();
  await expect(editor.locator("tr", { hasText: `${stamp} Crew B` }).getByLabel(/^Hours/)).toHaveValue(String(days * 4));
  await expect(rowA.getByLabel(/^Hours/)).toHaveValue(String(days * 4));
  await expect(editor.getByLabel("Reason for date change")).toHaveValue(/keep total hours/);
  await page.screenshot({ path: "test-results/resource-assignments-2-preview.png" });
  await editor.getByTestId("effort-save").click();
  await expect(preview).toBeHidden({ timeout: 20_000 });
  await expect(editor.getByTestId("effort-duration")).toHaveValue(String(half));

  // The finish moved through the audited date change: it is in date history.
  await expect(drawer.locator("#task-schedule").getByText(/Crew 1 → 2 \(keep total hours\)/)).toBeVisible();

  // More hours than the crew can do in the old window: the finish moves later
  // and the successor is offered a shift.
  await setNumber(editor.getByTestId("assignment-total-hours"), "200");
  await expect(preview).toContainText(`${half} working days → 13 working days`);
  await editor.getByTestId("effort-save").click();
  const shift = drawer.getByRole("region", { name: "Shift successors" });
  await expect(shift).toBeVisible({ timeout: 20_000 });
  await expect(shift).toContainText(`${stamp} Cure`);
  await page.screenshot({ path: "test-results/resource-assignments-3-successors.png" });
  await shift.getByRole("button", { name: "Leave as is" }).click();
  await expect(editor.getByTestId("effort-duration")).toHaveValue("13");

  // Reload: what was saved comes back.
  await page.reload();
  const again = page.getByRole("dialog", { name: `${stamp} Pour slabs` }).getByTestId("task-resources-editor");
  await expect(again).toBeVisible({ timeout: 30_000 });
  await expect(again.getByTestId("assignment-total-hours")).toHaveValue("200");
  await expect(again.getByRole("radio", { name: "Total hours" })).toBeChecked();
});
