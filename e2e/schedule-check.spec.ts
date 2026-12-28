import { expect, test, type Page } from "@playwright/test";

import { sampleMspXml } from "../src/modules/schedule/import/msp-xml";

/**
 * Schedule checks (1.50.0): the 14-point check on the Gantt, the line the
 * import wizard shows after an update, and the review in Import history.
 */

/** Orion (5,000 tasks) on a copy of the staging data; skipped where it isn't. */
const BIG = process.env.E2E_BIG_PROJECT_ID ?? "780efd8a-c941-4bd6-9c99-fb8435b98a0e";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function walkWizard(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
  confirmName: string,
  mode?: "match"
) {
  const wizard = page.getByTestId("msp-import-wizard");
  await expect(wizard).toBeVisible();
  await wizard.locator('input[type="file"]').setInputFiles(file);
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 15_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  if (mode) {
    await wizard.getByRole("radio", { name: /^match/ }).first().check();
    const fromFile = wizard.getByRole("radio", { name: /^The schedule file/ }).first();
    if (await fromFile.count()) await fromFile.check();
  }
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: confirmName }).click();
}

test("check the schedule, and review each update in Import history", async ({ page }) => {
  test.setTimeout(300_000);
  await login(page);
  const stamp = `SC${Date.now().toString().slice(-6)}`;
  const xml = sampleMspXml(stamp);

  // ---- A new project from a Project file.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  await walkWizard(page, { name: `${stamp}.xml`, mimeType: "text/xml", buffer: Buffer.from(xml) }, "Create project & import");
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: `${stamp} Civil` }).first()).toBeVisible({ timeout: 30_000 });

  // ---- Check schedule on the Gantt.
  await page.getByTestId("gantt-check-schedule").click();
  const dialog = page.getByTestId("schedule-check-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-checks-headline]")).toHaveText(/^\d+ of \d+ checks pass/, { timeout: 30_000 });
  await expect(dialog.locator("li[data-check]")).toHaveCount(14);
  const logic = dialog.locator('li[data-check="logic"]');
  await logic.getByRole("button").first().click();
  await expect(logic.locator("[data-check-detail]")).toContainText("predecessor and a successor");
  // A listed task opens on the Gantt.
  const listed = dialog.getByRole("button", { name: new RegExp(stamp) }).first();
  if (await listed.count()) {
    await listed.click();
    await expect(dialog).toBeHidden();
  } else {
    // The footer's Close (the corner X is also named Close).
    await dialog.getByRole("button", { name: "Close" }).last().click();
    await expect(dialog).toBeHidden();
  }

  // ---- An update: Piling renamed.
  await page.getByTestId("schedule-import-menu").click();
  await page.getByRole("menuitem", { name: /Import schedule/ }).click();
  const updated = xml.replace(`${stamp} Piling`, `${stamp} Piling upd`);
  await walkWizard(page, { name: `${stamp}-u1.xml`, mimeType: "text/xml", buffer: Buffer.from(updated) }, "Apply selected", "match");
  const notice = page.getByRole("status").filter({ hasText: "Schedule check:" });
  await expect(notice).toHaveText(/Imported\. Schedule check: \d+ of \d+ checks pass \(was \d+ of \d+\)/, {
    timeout: 30_000,
  });

  // ---- Import history: the checks line, and the review when opened.
  await page.getByTestId("schedule-history-open").click();
  const history = page.locator("[data-import-history]");
  await expect(history.locator("[data-import-history-checks]").first()).toHaveText(/Checks \d+ of \d+ pass \(was \d+ of \d+\)/, {
    timeout: 15_000,
  });
  await history.locator("li").first().getByRole("button").first().click();
  const review = history.locator("[data-import-history-review]").first();
  await expect(review.locator("[data-update-review]")).toBeVisible({ timeout: 15_000 });
  await expect(review).toContainText("Forecast finish");
  await expect(review.locator("li[data-check]")).toHaveCount(14);
  // The rows fit the drawer: the check names show and the status chips aren't cut off.
  const row = review.locator('li[data-check="logic"]');
  const name = await row.getByText("Missing logic", { exact: true }).boundingBox();
  const chip = await row.locator("[data-check-status]").last().boundingBox();
  expect(name!.width).toBeGreaterThan(40);
  expect(chip!.x + chip!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: "test-results/schedule-check-history.png" });
});

test("Check schedule on a 5,000-task programme", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page);
  const res = await page.goto(`/projects/${BIG}/schedule`);
  test.skip(res?.status() === 404, "no big project in this database");
  const button = page.getByTestId("gantt-check-schedule");
  await expect(button).toBeVisible({ timeout: 120_000 });
  const t0 = Date.now();
  await button.click();
  const dialog = page.getByTestId("schedule-check-dialog");
  await expect(dialog.locator("[data-checks-headline]")).toHaveText(/checks pass/, { timeout: 60_000 });
  const ms = Date.now() - t0;
  console.log(`check ready in ${ms} ms: ${await dialog.locator("[data-checks-headline]").textContent()}`);
  await expect(dialog.locator("li[data-check]")).toHaveCount(14);
  expect(ms).toBeLessThan(20_000);
  const float = dialog.locator('li[data-check="high_float"]');
  await float.getByRole("button").first().click();
  await expect(float.locator("[data-check-detail]")).toBeVisible();
  await page.screenshot({ path: "test-results/schedule-check-orion.png" });
});
