/**
 * Standard reports and Export table (1.39), as Microsoft Project's built-in
 * reports and its copy of a table to Excel: open a report from the Views
 * menu, export what the table shows as CSV and Excel, and print a report
 * under its own name.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/gantt-reports.spec.ts
 */
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { pressDisplay } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** A new project from the 9-row CSV sample (March to May 2026). */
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

async function openReport(page: Page, id: string) {
  const menu = page.getByTestId("gantt-views-menu");
  await expect(async () => {
    await pressDisplay(page, "gantt-views-menu");
    await expect(page.locator(`[data-report-item="${id}"]`)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.locator(`[data-report-item="${id}"]`).click();
  await expect(menu).toHaveAttribute("data-active-report", id);
}

test("open standard reports, export the table to CSV and Excel, and print a report", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  await importSample(page);
  const rows = page.getByTestId("gantt-table-rows");
  await expect(rows.locator('[data-testid^="gantt-row-"]', { hasText: "Pour blinding" })).toBeVisible({
    timeout: 30_000,
  });

  // Late tasks: due before today and not complete (the sample is all in 2026's spring).
  await openReport(page, "late");
  await expect(page.getByTestId("gantt-views-menu")).toContainText("Late tasks");
  await expect(page.getByTestId("gantt-field-head-@finish_variance")).toBeVisible();
  await expect(page.getByTestId("gantt-field-head-@resource_names")).toBeVisible();
  await expect(page.getByTestId("gantt-filter-count")).toHaveText("6 tasks", { timeout: 30_000 });
  await expect(rows).toContainText("Excavate foundations");
  await expect(rows).not.toContainText("Site clearance");
  await page.screenshot({ path: "test-results/reports-1-late.png" });

  // Export table as CSV: the rows shown, the table's columns, then the report's fields.
  await pressDisplay(page, "gantt-views-menu");
  let download = page.waitForEvent("download");
  await page.getByTestId("gantt-export-csv").click();
  const csvFile = await download;
  expect(csvFile.suggestedFilename()).toMatch(/^Gantt – Late tasks – \d{4}-\d{2}-\d{2}\.csv$/);
  const csv = fs.readFileSync((await csvFile.path())!, "utf8").replace(/^﻿/, "");
  const lines = csv.trim().split(/\r\n/);
  expect(lines[0]).toMatch(/^Task,WBS,/);
  expect(lines[0]).toContain("Finish Variance,Total Float,Resource Names");
  for (const name of ["Excavate foundations", "Pour blinding", "Fix reinforcement", "Pour footings", "Columns ground floor", "Slab ground floor"]) {
    expect(csv).toContain(name);
  }
  expect(csv).not.toContain("Site clearance");
  await expect(page.getByTestId("gantt-views-menu")).toHaveAttribute("data-active-report", "late");

  // Export table to Excel: an .xlsx (a zip) under the same name.
  await pressDisplay(page, "gantt-views-menu");
  download = page.waitForEvent("download");
  await page.getByTestId("gantt-export-xlsx").click();
  const xlsx = await download;
  expect(xlsx.suggestedFilename()).toMatch(/^Gantt – Late tasks – \d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(fs.readFileSync((await xlsx.path())!).subarray(0, 2).toString("latin1")).toBe("PK");

  // Critical tasks: the float and links columns, sorted by float.
  await openReport(page, "critical");
  await expect(page.getByTestId("gantt-field-head-@total_slack")).toBeVisible();
  await expect(page.getByTestId("gantt-field-head-@successors")).toBeVisible();
  await expect(page.getByTestId("gantt-field-head-@finish_variance")).toBeHidden();
  await page.screenshot({ path: "test-results/reports-2-critical.png" });

  // Its printout carries the report's name.
  await pressDisplay(page, "gantt-views-menu");
  const [sheet] = await Promise.all([context.waitForEvent("page"), page.getByTestId("gantt-view-print").click()]);
  await sheet.setViewportSize({ width: 1600, height: 1000 });
  await expect(sheet.getByTestId("schedule-print")).toBeVisible({ timeout: 60_000 });
  expect(decodeURIComponent(sheet.url())).toContain("view=report:critical");
  await expect(sheet.locator("[data-title-block]").first()).toContainText("Programme · Critical tasks");
  await expect(sheet.getByLabel("View to print")).toHaveValue("report:critical");
  await sheet.screenshot({ path: "test-results/reports-3-print.png" });
});
