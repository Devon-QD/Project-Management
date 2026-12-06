/**
 * Baselines keep duration, work and cost (1.38), as Microsoft Project's Set
 * Baseline: save one as Project's Baseline 1, see Baseline Duration as a
 * Gantt column, and find Baseline 1 in the Microsoft Project XML export.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/baselines.spec.ts
 */
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** A new project from the 9-row CSV sample. */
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
}

test("save a baseline as Project's Baseline 1 with its durations, and export it", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  await importSample(page);
  const rows = page.getByTestId("gantt-table-rows");
  const row = (title: string) => rows.locator('[data-testid^="gantt-row-"]', { hasText: title });
  await expect(row("Pour blinding")).toBeVisible({ timeout: 30_000 });

  // Save baseline: a name and Project's number.
  const dialog = page.getByTestId("save-baseline-dialog");
  await expect(async () => {
    await page.getByTestId("gantt-save-baseline").click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Baseline name").fill("Tender");
  await dialog.getByTestId("save-baseline-slot").selectOption("1");
  await page.screenshot({ path: "test-results/baselines-1-save.png" });
  await dialog.getByTestId("save-baseline-submit").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("Saved Tender")).toBeVisible();

  // Saving again shows Baseline 1 is taken by Tender.
  await page.getByTestId("gantt-save-baseline").click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("save-baseline-slot").locator('option[value="1"]')).toHaveText(/replaces “Tender”/);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Baseline Duration as a column, from the baseline just saved.
  const fields = page.getByTestId("gantt-fields-dialog");
  await expect(async () => {
    await page.getByTestId("gantt-fields-button").click();
    await expect(fields).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await fields.getByTestId("gantt-field-column-@baseline_duration").check();
  await fields.getByTestId("gantt-field-column-@baseline_cost").check();
  await page.keyboard.press("Escape");
  await expect(fields).toBeHidden();
  await expect(page.getByTestId("gantt-field-head-@baseline_duration")).toBeVisible();
  await expect(row("Pour blinding").locator('[data-gantt-field="@baseline_duration"]')).toHaveText(/^\d+(\.\d+)?$/, {
    timeout: 30_000,
  });
  await expect(row("Fix reinforcement").locator('[data-gantt-field="@baseline_duration"]')).toHaveText(/^\d+(\.\d+)?$/);
  await page.screenshot({ path: "test-results/baselines-2-columns.png" });

  // Microsoft Project XML: Baseline 1 is in the file, with a duration.
  await page.getByTestId("schedule-export-menu").click();
  await page.getByRole("menuitem", { name: /MS Project \/ P6 file/ }).click();
  await expect(page.locator("[data-export-confirm]")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.locator("[data-export-confirm-go]").click();
  const file = await (await download).path();
  const xml = fs.readFileSync(file!, "utf8");
  const pour = /<Task>(?:(?!<\/Task>)[\s\S])*?<Name>Pour blinding<\/Name>[\s\S]*?<\/Task>/.exec(xml)?.[0] ?? "";
  expect(pour).toMatch(/<Baseline>\s*<Number>1<\/Number>[\s\S]*?<Duration>PT\d+H\d+M0S<\/Duration>[\s\S]*?<\/Baseline>/);
  await expect(page.getByTestId("project-check")).toHaveAttribute("data-project-check", "clean", { timeout: 20_000 });
});
