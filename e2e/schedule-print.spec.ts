/**
 * Saved views and print (1.8.0):
 * - set up the Gantt (zoom, columns) and save it as a view shared with the team;
 * - reload, change the screen, pick the view: its settings come back;
 * - print it: the sheets on screen, then Playwright's page.pdf (the same
 *   print CSS the browser's "Save as PDF" uses), checking the page count and
 *   the title block text in the PDF itself.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/schedule-print.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { pressDisplay } from "./schedule-menus";

import { readPdf } from "./pdf-text";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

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

/** 60 rows: two A3 sheets (46 rows a sheet), one A1 sheet, two Letter sheets. */
const ROWS = 60;
const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();

test("a shared view comes back after a reload and prints to PDF with a title block", async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `PV${Date.now().toString().slice(-6)}`;
  const mon = mondayAhead();

  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  const lines = ["ID,Name,WBS,Start,Finish,%,Predecessors"];
  for (let i = 1; i <= ROWS; i++) {
    lines.push(`${i},${stamp} Activity ${i},${i},${iso(mon, i * 2)},${iso(mon, i * 2 + 9)},0,`);
  }
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(lines.join("\n")),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // Month zoom, without the Priority and Who columns.
  const zoom = page.getByRole("group", { name: "Zoom" });
  const head = page.getByTestId("gantt-table-head");
  await expect(head).toBeVisible({ timeout: 30_000 });
  await zoom.getByRole("button", { name: "Month" }).click();
  await pressDisplay(page, "gantt-show-menu");
  await page.locator('[data-gantt-column-toggle="priority"]').click();
  await page.locator('[data-gantt-column-toggle="assignee"]').click();
  await page.keyboard.press("Escape");
  const viewCols = "status progress start finish duration";
  await expect(head).toHaveAttribute("data-gantt-columns", viewCols);

  // Save it for the team.
  const viewName = `${stamp} Programme`;
  await pressDisplay(page, "gantt-views-menu");
  await page.getByTestId("gantt-view-save").click();
  const save = page.getByTestId("gantt-view-save-dialog");
  await save.getByLabel("View name").fill(viewName);
  await save.getByLabel("Share with the project team").check();
  await page.screenshot({ path: "test-results/schedule-print-1-save-view.png" });
  await save.getByRole("button", { name: "Save view" }).click();
  await expect(save).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId("gantt-views-menu")).toHaveAttribute("data-active-view", viewName);

  // Reload; the screen moves away from the view (Day zoom, every column)…
  await page.reload();
  await expect(head).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("gantt-views-menu")).toHaveAttribute("data-active-view", "");
  await zoom.getByRole("button", { name: "Day" }).click();
  await pressDisplay(page, "gantt-show-menu");
  await page.locator('[data-gantt-column-toggle="priority"]').click();
  await page.keyboard.press("Escape");
  await expect(head).not.toHaveAttribute("data-gantt-columns", viewCols);
  await expect(zoom.getByRole("button", { name: "Day" })).toHaveAttribute("aria-pressed", "true");

  // …and picking the shared view brings its settings back.
  await pressDisplay(page, "gantt-views-menu");
  await page.locator(`[data-view-item="${viewName}"]`).click();
  await expect(page.getByTestId("gantt-views-menu")).toHaveAttribute("data-active-view", viewName);
  await expect(head).toHaveAttribute("data-gantt-columns", viewCols);
  await expect(zoom.getByRole("button", { name: "Month" })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: "test-results/schedule-print-2-view-picked.png" });

  // Print: the Views menu opens the print page for this view.
  await pressDisplay(page, "gantt-views-menu");
  const [sheet] = await Promise.all([
    context.waitForEvent("page"),
    page.getByTestId("gantt-view-print").click(),
  ]);
  await sheet.setViewportSize({ width: 1600, height: 1000 });
  await expect(sheet.getByTestId("schedule-print")).toBeVisible({ timeout: 60_000 });
  expect(sheet.url()).toContain(`/projects/${projectId}/schedule/print`);
  expect(new URL(sheet.url()).searchParams.get("view")).toBeTruthy();
  await expect(sheet.getByLabel("View to print")).toHaveValue(new URL(sheet.url()).searchParams.get("view")!);

  const pages = sheet.locator("[data-print-page]");
  await expect(pages).toHaveCount(2);
  await expect(sheet.locator(".sp-pages")).toHaveAttribute("data-page-count", "2");
  const first = pages.nth(0).locator("[data-title-block]");
  // Imported projects get a code and a generic name: read what the sheet says.
  await expect(first.locator('[data-tb="project"]')).toHaveText(/^PRJ-\d+ · \S/);
  const projectLabel = (await first.locator('[data-tb="project"]').innerText()).trim();
  const company = (await first.locator('[data-tb="company"]').innerText()).trim();
  expect(company.length).toBeGreaterThan(1);
  await expect(first.locator('[data-tb="view"]')).toContainText(viewName);
  await expect(first.locator('[data-tb="page"]')).toHaveText("1 of 2");
  await expect(pages.nth(1).locator('[data-tb="page"]')).toHaveText("2 of 2");
  await expect(pages.nth(1).locator('[data-tb="sheet"]')).toHaveText(`Rows 47–${ROWS}`);
  // Header rows repeat on every sheet, with the view's columns.
  await expect(pages.nth(1).locator("[data-print-header]")).toContainText("Finish");
  await expect(pages.nth(1).locator("[data-print-header]")).not.toContainText("Pri");
  await expect(pages.nth(0).locator("[data-print-row]")).toHaveCount(46);
  await expect(pages.nth(1).locator("[data-print-row]")).toHaveCount(ROWS - 46);
  await expect(pages.nth(0).locator("[data-print-legend]")).toContainText("Critical path");
  await sheet.getByLabel("Revision").fill("C");
  await expect(first.locator('[data-tb="revision"]')).toHaveText("Revision C");
  await sheet.screenshot({ path: "test-results/schedule-print-3-a3-preview.png" });

  // The PDF: the same sheets, the same title block.
  await sheet.emulateMedia({ media: "print" });
  await sheet.screenshot({ path: "test-results/schedule-print-3b-a3-print-media.png", fullPage: true });
  const pdf = readPdf(
    await sheet.pdf({
      path: "test-results/schedule-print-a3.pdf",
      preferCSSPageSize: true,
      printBackground: true,
    })
  );
  expect(pdf.pageCount).toBe(2);
  for (const [i, text] of pdf.pages.entries()) {
    const t = squash(text);
    expect(t).toContain(squash(`Page ${i + 1} of 2`));
    expect(t).toContain(squash(viewName));
    expect(t).toContain(squash(projectLabel));
    expect(t).toContain(squash(company));
    expect(t).toContain(squash("Data date"));
    expect(t).toContain(squash("Baseline / revision"));
    expect(t).toContain(squash("Revision C"));
    expect(t).toContain(squash("Legend"));
  }
  expect(squash(pdf.pages[0]!)).toContain(squash(`${stamp} Activity 1`));
  expect(squash(pdf.pages[1]!)).toContain(squash(`${stamp} Activity ${ROWS}`));

  // A1 holds every row on one sheet; Letter needs two.
  await sheet.emulateMedia({ media: "screen" });
  await sheet.getByLabel("Paper").selectOption("a1");
  await expect(pages).toHaveCount(1);
  await expect(pages.nth(0).locator('[data-tb="page"]')).toHaveText("1 of 1");
  await sheet.emulateMedia({ media: "print" });
  expect(readPdf(await sheet.pdf({ preferCSSPageSize: true, printBackground: true })).pageCount).toBe(1);
  await sheet.emulateMedia({ media: "screen" });
  await sheet.getByLabel("Paper").selectOption("letter");
  await expect(pages).toHaveCount(2);
  await sheet.screenshot({ path: "test-results/schedule-print-4-letter-preview.png" });
  await sheet.emulateMedia({ media: "print" });
  expect(readPdf(await sheet.pdf({ preferCSSPageSize: true, printBackground: true })).pageCount).toBe(2);
});
