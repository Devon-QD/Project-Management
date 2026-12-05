/**
 * Schedule page layout: summary tiles filter the Gantt, Import/Export menus,
 * Resources drawer and the resource-load strip.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/schedule-page.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const mfa = page.getByLabel("Authenticator code");
  try {
    await mfa.waitFor({ timeout: 5_000 });
    await mfa.fill("123456");
    await page.getByRole("button", { name: "Verify" }).click();
  } catch {
    /* MFA off */
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

/** Two tasks on one crew on the same days (200%), one late task, one future task. */
function programme(stamp: string) {
  const iso = (offset: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  return [
    "ID,Name,WBS,Start,Finish,%,Resource",
    `1,${stamp} Works,1,${iso(-40)},${iso(120)},0,`,
    `2,${stamp} Late pour,1.1,${iso(-40)},${iso(-10)},20,Concrete crew`,
    `3,${stamp} Slab A,1.2,${iso(20)},${iso(30)},0,Concrete crew`,
    `4,${stamp} Slab B,1.3,${iso(20)},${iso(30)},0,Concrete crew`,
    `5,${stamp} Fit out,1.4,${iso(60)},${iso(120)},0,Fitters`,
  ].join("\n");
}

test("summary filters, menus, resources drawer and load strip", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `SP${Date.now().toString().slice(-6)}`;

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
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 30_000 });

  const rows = page.locator('[data-testid^="gantt-row-"]:visible');
  await expect(rows.filter({ hasText: `${stamp} Fit out` })).toHaveCount(1);

  // Summary: leaves only, one overdue, and the finish tile.
  const summary = page.locator('[data-testid="gantt-summary"]:visible').first();
  await expect(summary.locator('[data-gantt-stat="tasks"]')).toContainText("4");
  await expect(summary.locator('[data-gantt-stat="overdue"]')).toContainText("1");
  await expect(page.locator('[data-testid="gantt-finish"]:visible').first()).toContainText(/left/);

  // Click Overdue → only the late task (and its parent for context).
  await summary.locator('[data-gantt-stat="overdue"]').click();
  await expect(page.locator('[data-testid="gantt-filter-count"]:visible').first()).toHaveText("1 task");
  await expect(rows.filter({ hasText: `${stamp} Late pour` })).toHaveCount(1);
  await expect(rows.filter({ hasText: `${stamp} Fit out` })).toHaveCount(0);
  await page.locator('[data-testid="gantt-filter-clear"]:visible').first().click();
  await expect(rows.filter({ hasText: `${stamp} Fit out` })).toHaveCount(1);

  // Load strip: real peak, not capped at 100%.
  const load = page.locator('[data-testid="resource-load"]:visible').first();
  await expect(load).toContainText("1 of 2 resources overallocated");
  await expect(load.locator('[data-overalloc-peak="200"]')).toBeVisible();
  await load.getByRole("button", { name: /Concrete crew/ }).click();
  await expect(page.locator('[data-gantt-chip="active"]:visible').first()).toContainText("Concrete crew");
  await expect(rows.filter({ hasText: `${stamp} Slab B` })).toHaveCount(1);
  await expect(rows.filter({ hasText: `${stamp} Fit out` })).toHaveCount(0);
  await page.locator('[data-testid="gantt-filter-clear"]:visible').first().click();

  // Resources drawer: one table, load column, "Show tasks".
  await page.getByTestId("schedule-resources-open").click();
  const drawer = page.getByTestId("resources-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('[data-resource-peak="200"]')).toBeVisible();
  await drawer.getByRole("row", { name: /Fitters/ }).getByRole("button", { name: "Show tasks" }).click();
  await expect(drawer).toBeHidden();
  await expect(rows.filter({ hasText: `${stamp} Fit out` })).toHaveCount(1);
  await expect(rows.filter({ hasText: `${stamp} Slab A` })).toHaveCount(0);
  await page.locator('[data-testid="gantt-filter-clear"]:visible').first().click();

  // Menus.
  await page.getByTestId("schedule-export-menu").click();
  await expect(page.getByRole("menuitem", { name: /MS Project \/ P6 file/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /EdgeProjects backup/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("schedule-import-menu").click();
  await expect(page.getByRole("menuitem", { name: /Import schedule/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Undo last import" })).toBeVisible();
  await page.keyboard.press("Escape");

  // What-if lives in the toolbar now.
  await page.locator('[data-testid="whatif-toggle"]:visible').first().click();
  await expect(page.locator("[data-whatif-panel]")).toBeVisible();
  await page.locator('[data-testid="whatif-toggle"]:visible').first().click();
  await expect(page.locator("[data-whatif-panel]")).toBeHidden();

  // Zoom is remembered for this project.
  await page.locator('[role="group"][aria-label="Zoom"]:visible').first().getByRole("button", { name: "Month" }).click();
  await page.reload();
  await expect(
    page.locator('[role="group"][aria-label="Zoom"]:visible').first().getByRole("button", { name: "Month" })
  ).toHaveAttribute("aria-pressed", "true");

  await page.screenshot({ path: "test-results/schedule-page.png", fullPage: false });
});
