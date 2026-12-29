/**
 * Resource availability over time and rate tables A–E (1.40):
 * - a mobile crane on hire from the third Monday, entered in the resource
 *   form's Availability table, shows on its row;
 * - Level resources moves the lift that needs it to the day it arrives, and
 *   says the crane is not available;
 * - a night rate on table B, chosen on the lift's assignment, stays chosen.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/resource-availability.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { shownDate } from "./shown-date";

import { pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Next Monday at least a week out. */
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

/** The lift in week 1; fit-out runs to week 5, so the lift has float. */
function programme(stamp: string, mon: Date) {
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Lift steel,1,${iso(mon)},${iso(mon, 2)},0,`,
    `2,${stamp} Fit-out,2,${iso(mon)},${iso(mon, 32)},0,`,
  ].join("\n");
}

test("a crane on hire from week 3: levelling waits for it, and table B stays on the assignment", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `AV${Date.now().toString().slice(-6)}`;
  const mon = mondayAhead();
  const lift = `${stamp} Lift steel`;
  const crane = `${stamp} Mobile crane`;

  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(programme(stamp, mon)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // The crane, on hire from the third Monday, with a night rate on table B.
  await pressTool(page, "schedule-resources-open");
  const drawer = page.getByTestId("resources-drawer");
  await drawer.getByTestId("resource-add").click();
  const form = drawer.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(crane);
  await form.getByLabel("Available percent").fill("100");
  await form.getByLabel("Standard rate").fill("400");
  await form.getByTestId("availability-add").click();
  await form.getByLabel("Period 1 from").fill(iso(mon, 14));
  await form.getByLabel("Period 1 units percent").fill("100");
  await form.getByTestId("rate-table-tab-B").click();
  await expect(form.getByTestId("rate-table-tab-B")).toHaveAttribute("aria-selected", "true");
  await form.getByLabel("Standard rate").fill("600");
  await page.screenshot({ path: "test-results/resource-availability-1-form.png" });
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  const row = drawer.locator("[data-resource-row]", { hasText: crane });
  await expect(row).toContainText(`available 100% from ${shownDate(iso(mon, 14))}`);

  // Open it again: the period and both tables are as saved.
  await drawer.getByRole("button", { name: `Edit ${crane}` }).click();
  const edit = drawer.locator('[data-testid^="resource-form-"]').first();
  await expect(edit.getByLabel("Period 1 from")).toHaveValue(iso(mon, 14));
  await expect(edit.getByLabel("Standard rate")).toHaveValue("400");
  await edit.getByTestId("rate-table-tab-B").click();
  await expect(edit.getByLabel("Standard rate")).toHaveValue("600");
  await edit.getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");

  // The lift needs the crane, costed on table B.
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: lift }).first().getAttribute("href");
  await page.goto(href!);
  const task = page.getByRole("dialog", { name: lift });
  const editor = task.getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.getByLabel("Add a resource").selectOption({ label: crane });
  await editor.getByLabel(`Rate table for ${crane}`).selectOption("B");
  await editor.getByTestId("effort-save").click();
  await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole("dialog", { name: lift }).getByLabel(`Rate table for ${crane}`)).toHaveValue("B", {
    timeout: 30_000,
  });

  // Level resources: the lift waits for the crane to arrive.
  await page.goto(`/projects/${projectId}/schedule`);
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-resources-open").click();
  const dialog = page.getByTestId("level-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("level-preview").click();
  const moves = dialog.getByTestId("level-moves");
  await expect(moves).toBeVisible({ timeout: 30_000 });
  const move = moves.locator("[data-level-move]").filter({ has: page.locator("td:first-child", { hasText: lift }) });
  await expect(move).toContainText(`${crane} not available on`);
  await expect(dialog.getByTestId("level-finish")).toContainText("Finish date unchanged");
  await page.screenshot({ path: "test-results/resource-availability-2-level.png" });
});
