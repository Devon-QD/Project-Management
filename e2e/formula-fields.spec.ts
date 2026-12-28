/**
 * Formula fields and indicators (1.22): define a task formula field with
 * graphic indicators in Settings (checked as it is typed, previewed on real
 * tasks), show it as a Gantt column, and filter the Gantt by the icon.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/formula-fields.spec.ts
 */
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { pressFilter } from "./schedule-menus";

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

test("a formula field with indicators shows on the Gantt and filters it", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const projectId = await importSample(page);
  const suffix = Date.now().toString().slice(-6);
  const label = `Progress RAG ${suffix}`;
  const key = `progress_rag_${suffix}`;

  // Settings → Custom fields → Add task field.
  await page.goto("/settings/custom-fields");
  const dialog = page.getByTestId("field-dialog");
  await expect(async () => {
    await page.getByTestId("add-task-field").click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByTestId("field-label").fill(label);
  await dialog.getByTestId("field-kind").selectOption("formula");
  await dialog.getByTestId("field-result-type").selectOption("number");

  // Checked as it is typed: a missing ] is pointed out, then it reads.
  const formula = dialog.getByTestId("field-formula");
  await formula.fill("[% Complete");
  await expect(dialog.getByTestId("formula-check")).toContainText("no closing ]");
  await formula.fill("[% Complete] + 0");
  await expect(dialog.getByTestId("formula-check")).toContainText("Looks right");

  // Indicators: 100% → green, started → amber, otherwise red.
  for (let i = 0; i < 2; i++) await dialog.getByTestId("indicator-add").click();
  const rules = dialog.getByTestId("indicator-rule");
  await expect(rules).toHaveCount(2);
  await rules.nth(0).getByTestId("indicator-op").selectOption("ge");
  await rules.nth(0).getByTestId("indicator-value").fill("100");
  await rules.nth(0).getByTestId("indicator-icon").selectOption("circle-green");
  await rules.nth(1).getByTestId("indicator-op").selectOption("gt");
  await rules.nth(1).getByTestId("indicator-value").fill("0");
  await rules.nth(1).getByTestId("indicator-icon").selectOption("circle-amber");
  await dialog.getByTestId("indicator-otherwise").selectOption("circle-red");

  // Previewed on 5 real tasks before saving.
  await expect(dialog.getByTestId("field-preview-value")).toHaveCount(5, { timeout: 30_000 });
  await expect(dialog.getByTestId("field-preview").locator("[data-indicator]").first()).toBeVisible();
  await page.screenshot({ path: "test-results/formula-1-editor.png" });
  await dialog.getByTestId("field-save").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.locator(`[data-testid="field-row"][data-field-key="${key}"]`)).toBeVisible();

  // The Gantt: turn the field on as a column.
  await page.goto(`/projects/${projectId}/schedule`);
  const fields = page.getByTestId("gantt-fields-dialog");
  await expect(async () => {
    await pressFilter(page, "gantt-fields-button");
    await expect(fields).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await fields.getByTestId(`gantt-field-column-${key}`).check();
  await page.keyboard.press("Escape");
  await expect(fields).toBeHidden();
  await expect(page.getByTestId(`gantt-field-head-${key}`)).toBeVisible();
  const cells = page.locator(`[data-gantt-field="${key}"]`);
  // 9 tasks: Site clearance green; Excavate foundations and Substructure amber; the rest red.
  await expect(cells.locator('[data-indicator="circle-green"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(cells.locator('[data-indicator="circle-amber"]')).toHaveCount(2);
  await expect(cells.locator('[data-indicator="circle-red"]')).toHaveCount(6);
  await page.screenshot({ path: "test-results/formula-2-column.png" });

  // Filter by the icon: only the finished task (and its summary) stay.
  await pressFilter(page, "gantt-fields-button");
  await expect(fields).toBeVisible();
  await fields.getByTestId("gantt-field-filter-field").selectOption(key);
  await expect(fields.getByTestId("gantt-field-filter-op")).toHaveValue("icon");
  await fields.getByTestId("gantt-field-filter-icon").selectOption("circle-green");
  await page.keyboard.press("Escape");
  await expect(fields).toBeHidden();
  await expect(page.getByTestId("gantt-field-filter-chip")).toContainText(`${label}: Green circle`);
  await expect(page.getByTestId("gantt-filter-count")).toHaveText("1 task");
  const rows = page.getByTestId("gantt-table-rows");
  await expect(rows).toContainText("Site clearance");
  await expect(rows).toContainText("Substructure");
  await expect(rows).not.toContainText("Pour footings");
  await expect(rows).not.toContainText("Superstructure");
  await page.screenshot({ path: "test-results/formula-3-filter.png" });

  // Clearing the filter brings every task back; the column stays.
  await page.getByTestId("gantt-field-filter-chip").click();
  await expect(rows).toContainText("Pour footings");
  await expect(cells.locator('[data-indicator="circle-red"]')).toHaveCount(6);
});
