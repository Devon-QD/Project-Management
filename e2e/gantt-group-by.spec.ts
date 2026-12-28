/**
 * Columns, filters and Group by (1.37), as in Microsoft Project: built-in
 * fields as Gantt columns (Total Float, Predecessors), two conditions joined
 * by Or, Highlight instead of hide, Group by % Complete with totals per group,
 * all kept in a saved view and on its printout.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/gantt-group-by.spec.ts
 */
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { pressDisplay, pressFilter } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** A new project from the 9-row CSV sample (Site clearance 100%, Excavate foundations 60%, the rest 0%). */
async function importSample(page: Page) {
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard
    .locator('input[type="file"]')
    .setInputFiles(path.join(process.cwd(), "fixtures/schedule/csv/tt-programme.csv"));
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function openFields(page: Page) {
  const fields = page.getByTestId("gantt-fields-dialog");
  await expect(async () => {
    await pressFilter(page, "gantt-fields-button");
    await expect(fields).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return fields;
}

async function closeFields(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("gantt-fields-dialog")).toBeHidden();
}

test("built-in columns, an Or filter with highlight and Group by with totals, kept in a view", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const projectId = await importSample(page);
  const rows = page.getByTestId("gantt-table-rows");
  const row = (title: string) => rows.locator('[data-testid^="gantt-row-"]', { hasText: title });
  await expect(row("Slab ground floor")).toBeVisible({ timeout: 30_000 });

  // Columns: Total Float and Predecessors, worked out on the server.
  let fields = await openFields(page);
  await expect(fields.getByTestId("gantt-builtin-columns")).toBeVisible();
  await fields.getByTestId("gantt-field-column-@total_slack").check();
  await fields.getByTestId("gantt-field-column-@predecessors").check();
  await closeFields(page);
  await expect(page.getByTestId("gantt-field-head-@total_slack")).toBeVisible();
  await expect(row("Pour blinding").locator('[data-gantt-field="@predecessors"]')).toHaveText("1.2FS+1d", { timeout: 30_000 });
  await expect(row("Pour footings").locator('[data-gantt-field="@predecessors"]')).toHaveText("1.3, 1.4FS+2d");
  // Total Float is a number of working days for every task.
  const notStarted = ["Pour blinding", "Fix reinforcement", "Pour footings", "Columns ground floor", "Slab ground floor"];
  const floats: number[] = [];
  for (const title of notStarted) {
    const cell = row(title).locator('[data-gantt-field="@total_slack"]');
    await expect(cell).toHaveText(/^-?\d+(\.\d+)?$/);
    floats.push(Number(await cell.innerText()));
  }
  await page.screenshot({ path: "test-results/group-by-1-columns.png" });

  // Filter: % Complete ≥ 60 Or Name contains "Pour".
  fields = await openFields(page);
  await fields.getByTestId("gantt-field-filter-field").selectOption("@percent");
  await fields.getByTestId("gantt-field-filter-op").selectOption("ge");
  await fields.getByTestId("gantt-field-filter-value").fill("60");
  await fields.getByTestId("gantt-filter-add").click();
  await fields.getByTestId("gantt-field-filter-field-2").selectOption("@name");
  await fields.getByTestId("gantt-field-filter-op-2").selectOption("contains");
  await fields.getByTestId("gantt-field-filter-value-2").fill("Pour");
  await fields.getByTestId("gantt-filter-match").selectOption("any");
  await closeFields(page);
  await expect(page.getByTestId("gantt-field-filter-chip")).toContainText("2 conditions (any)");
  await expect(page.getByTestId("gantt-filter-count")).toHaveText("4 tasks");
  await expect(rows).toContainText("Site clearance");
  await expect(rows).toContainText("Pour footings");
  await expect(rows).not.toContainText("Fix reinforcement");
  await expect(rows).not.toContainText("Columns ground floor");

  // Highlight instead: every task back, the four matches marked.
  fields = await openFields(page);
  await fields.getByTestId("gantt-filter-highlight").check();
  await closeFields(page);
  await expect(page.getByTestId("gantt-field-filter-chip")).toContainText("Highlight: 2 conditions (any)");
  await expect(rows).toContainText("Fix reinforcement");
  await expect(rows).toContainText("Columns ground floor");
  await expect(rows.locator('[data-highlight="1"]')).toHaveCount(4);
  await expect(row("Excavate foundations")).toHaveAttribute("data-highlight", "1");
  await expect(row("Fix reinforcement")).not.toHaveAttribute("data-highlight", "1");
  await page.screenshot({ path: "test-results/group-by-2-highlight.png" });

  // Group by % Complete: 0 (5 tasks), 60, 100; summaries left out; totals per group.
  fields = await openFields(page);
  await fields.getByTestId("gantt-group-field").selectOption("@percent");
  await closeFields(page);
  await expect(page.getByTestId("gantt-group-chip")).toContainText("Grouped by % Complete");
  const groups = page.getByTestId("gantt-group-row");
  await expect(groups).toHaveCount(3, { timeout: 30_000 });
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute("data-group")))).toEqual(["0", "60", "100"]);
  await expect(groups.first()).toContainText("(5)");
  await expect(rows).not.toContainText("Substructure");
  const firstGroup = rows.locator('[data-testid^="gantt-group-group:"]').first();
  // Total Float totals as the smallest in the group.
  await expect(firstGroup.locator('[data-gantt-field="@total_slack"]')).toHaveText(String(Math.min(...floats)));
  await expect(page.getByTestId("gantt-group-bar").first()).toBeVisible();
  // A group folds away and back.
  await groups.nth(1).click();
  await expect(rows).not.toContainText("Excavate foundations");
  await groups.nth(1).click();
  await expect(rows).toContainText("Excavate foundations");
  await page.screenshot({ path: "test-results/group-by-3-grouped.png" });

  // Saved view: columns, both conditions, highlight and the grouping come back.
  const viewName = `Groups ${Date.now().toString().slice(-6)}`;
  await pressDisplay(page, "gantt-views-menu");
  await page.getByTestId("gantt-view-save").click();
  const save = page.getByTestId("gantt-view-save-dialog");
  await save.getByLabel("View name").fill(viewName);
  await save.getByRole("button", { name: "Save view" }).click();
  await expect(save).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId("gantt-views-menu")).toHaveAttribute("data-active-view", viewName);

  // (No reload: a reload under test load can leave a hidden second copy of
  // the Gantt, an older problem than this feature.)
  await page.getByTestId("gantt-group-chip").click();
  await page.getByTestId("gantt-filter-clear").click();
  await expect(groups).toHaveCount(0);
  await expect(page.getByTestId("gantt-field-filter-chip")).toBeHidden();
  await pressDisplay(page, "gantt-views-menu");
  await page.locator(`[data-view-item="${viewName}"]`).click();
  await expect(groups).toHaveCount(3, { timeout: 30_000 });
  await expect(page.getByTestId("gantt-field-filter-chip")).toContainText("Highlight: 2 conditions (any)");
  await expect(page.getByTestId("gantt-field-head-@predecessors")).toBeVisible();

  // Its printout: the same groups, with the matches highlighted.
  await pressDisplay(page, "gantt-views-menu");
  const [sheet] = await Promise.all([context.waitForEvent("page"), page.getByTestId("gantt-view-print").click()]);
  await sheet.setViewportSize({ width: 1600, height: 1000 });
  await expect(sheet.getByTestId("schedule-print")).toBeVisible({ timeout: 60_000 });
  expect(sheet.url()).toContain(`/projects/${projectId}/schedule/print`);
  await expect(sheet.getByTestId("schedule-print")).toContainText("% Complete: 0 (5)");
  await expect(sheet.getByTestId("schedule-print")).toContainText("% Complete: 100 (1)");
  await expect(sheet.locator("[data-print-highlight]").first()).toBeVisible();
  await sheet.screenshot({ path: "test-results/group-by-4-print.png" });
});
