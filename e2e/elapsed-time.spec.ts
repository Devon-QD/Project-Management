/**
 * Elapsed time (1.36), as Microsoft Project's "ed" and "eh": a duration that
 * runs round the clock (concrete curing over a weekend), elapsed lags in the
 * Predecessors column, a switch back to working days, and one undo.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/elapsed-time.spec.ts
 */
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** Fresh project per run; the import keeps a baseline, so date changes ask for a reason. */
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
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 30_000 });
  return new URL(page.url()).pathname.split("/")[2]!;
}

function nameCell(page: Page, title: string): Locator {
  return page.locator('[data-entry-col="name"]').filter({ hasText: title });
}

async function idOf(cell: Locator) {
  await expect(cell).toBeVisible({ timeout: 20_000 });
  return (await cell.getAttribute("data-testid"))!.replace("entry-name-", "");
}

/** Type over a cell; the import kept a baseline, so a date change asks for a reason. */
async function typeOver(page: Page, cell: Locator, text: string, expected: string) {
  await cell.click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("entry-reason-dialog");
  await expect(async () => {
    if (await dialog.isVisible()) {
      await page.getByTestId("entry-reason").fill("e2e elapsed check");
      await page.getByTestId("entry-reason-save").click();
    }
    await expect(cell).toHaveText(expected, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

test("elapsed durations and lags in the Gantt table", async ({ page }) => {
  test.setTimeout(180_000);
  const stamp = `E${Date.now().toString().slice(-6)}`;
  const CURE = `Cure ${stamp}`;
  const STRIP = `Strip ${stamp}`;
  await page.setViewportSize({ width: 1700, height: 1000 });
  await login(page);
  const project = await importSample(page);
  await page.goto(`/projects/${project}/schedule?zoom=week`);

  const toggle = page.getByTestId("entry-toggle");
  await expect(async () => {
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByTestId("gantt-table-pane")).toHaveAttribute("data-entry", "on");
  const status = page.getByTestId("entry-status");

  // 1. A new task that cures for three elapsed days.
  await page.getByTestId("entry-new-name").fill(CURE);
  await page.getByTestId("entry-new-duration").fill("3ed");
  await page.getByTestId("entry-new-predecessors").fill("2.2");
  await page.getByTestId("entry-new-name").press("Enter");
  const cure = await idOf(nameCell(page, CURE));
  await expect(page.getByTestId(`entry-duration-${cure}`)).toHaveText("3ed", { timeout: 20_000 });

  // 2. A task after it with an elapsed lag: the cell keeps the unit.
  await page.getByTestId("entry-new-name").fill(STRIP);
  await page.getByTestId("entry-new-duration").fill("1d");
  await page.getByTestId("entry-new-predecessors").fill("2.2FS+12eh");
  await page.getByTestId("entry-new-name").press("Enter");
  const strip = await idOf(nameCell(page, STRIP));
  await expect(page.getByTestId(`entry-predecessors-${strip}`)).toHaveText("2.2FS+12eh", { timeout: 20_000 });

  // 3. Hours: 36eh.
  await typeOver(page, page.getByTestId(`entry-duration-${cure}`), "36eh", "36eh");

  // 4. A working duration takes it back to working days; undo brings 36eh back.
  await typeOver(page, page.getByTestId(`entry-duration-${cure}`), "2d", "2d");
  await page.getByTestId(`entry-name-${cure}`).click();
  await expect(status).not.toHaveText("Saving…", { timeout: 20_000 });
  await page.keyboard.press("Control+z");
  const dialog = page.getByTestId("entry-reason-dialog");
  await expect(async () => {
    if (await dialog.isVisible()) {
      await page.getByTestId("entry-reason").fill("e2e elapsed undo");
      await page.getByTestId("entry-reason-save").click();
    }
    await expect(page.getByTestId(`entry-duration-${cure}`)).toHaveText("36eh", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/elapsed-time-1-grid.png" });

  // 5. After a reload the table still says what was typed.
  await page.reload();
  await expect(async () => {
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByTestId(`entry-duration-${cure}`).filter({ visible: true })).toHaveText("36eh", {
    timeout: 20_000,
  });
  await expect(page.getByTestId(`entry-predecessors-${strip}`).filter({ visible: true })).toHaveText("2.2FS+12eh");
});
