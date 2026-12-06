/**
 * Edit table (1.33): type a programme straight into the Gantt table, as in
 * Microsoft Project — new rows, durations, predecessors, rename, Insert,
 * indent, paste from Excel, drag a link between bars, undo and redo.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/gantt-grid-entry.spec.ts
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

async function paste(target: Locator, text: string) {
  await target.evaluate((el, t) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

test("type a programme into the Gantt table", async ({ page }) => {
  test.setTimeout(180_000);
  // Names unique to this run, so a look-up never finds another run's rows.
  const stamp = `G${Date.now().toString().slice(-6)}`;
  const BF = `Backfill ${stamp}`;
  const DR = `Drainage ${stamp}`;
  const HR = `Handrails ${stamp}`;
  const PT = `Painting ${stamp}`;
  await page.setViewportSize({ width: 1700, height: 1000 });
  await login(page);
  const project = await importSample(page);
  await page.goto(`/projects/${project}/schedule?zoom=week`);

  // The first click can land before hydration: click until it is on.
  const toggle = page.getByTestId("entry-toggle");
  await expect(async () => {
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByTestId("gantt-table-pane")).toHaveAttribute("data-entry", "on");
  await expect(page.getByTestId("entry-head")).toContainText("Predecessors");
  const status = page.getByTestId("entry-status");

  // 1. A new task from the row under the table. New rows need no reason.
  await page.getByTestId("entry-new-name").fill(BF);
  await page.getByTestId("entry-new-duration").fill("3d");
  await page.getByTestId("entry-new-predecessors").fill("2.2");
  await page.getByTestId("entry-new-name").press("Enter");
  const bf = await idOf(nameCell(page, BF));
  await expect(page.getByTestId(`entry-duration-${bf}`)).toHaveText("3d", { timeout: 20_000 });
  await expect(page.getByTestId(`entry-predecessors-${bf}`)).toHaveText("2.2");
  await expect(page.getByTestId(`entry-name-${bf}`)).toContainText("2.3");
  await expect(page.getByTestId("entry-new-name")).toHaveValue("");

  // 2. Type over a duration. The import kept a baseline, so a reason is asked once.
  await page.getByTestId(`entry-duration-${bf}`).click();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("entry-reason-dialog")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("entry-reason").fill("e2e grid check");
  await page.getByTestId("entry-reason-save").click();
  await expect(page.getByTestId(`entry-duration-${bf}`)).toHaveText("5d", { timeout: 20_000 });

  // 3. Rename in place: F2 keeps the text, Enter saves.
  await page.getByTestId(`entry-name-${bf}`).click();
  await page.keyboard.press("F2");
  await page.keyboard.type(" and compact");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId(`entry-name-${bf}`)).toContainText(`${BF} and compact`, { timeout: 20_000 });

  // 4. Undo puts the name back; redo brings it again.
  await page.getByTestId(`entry-name-${bf}`).click();
  await expect(status).not.toHaveText("Saving…", { timeout: 20_000 });
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId(`entry-name-${bf}`)).not.toContainText("and compact", { timeout: 20_000 });
  await page.keyboard.press("Control+y");
  await expect(page.getByTestId(`entry-name-${bf}`)).toContainText(`${BF} and compact`, { timeout: 20_000 });

  // 5. Insert adds a row above, named in place; the rows below renumber.
  await page.getByTestId(`entry-name-${bf}`).click();
  await page.keyboard.press("Insert");
  const input = page.getByTestId("entry-input-name");
  await expect(input).toBeVisible({ timeout: 20_000 });
  await input.fill(DR);
  await input.press("Enter");
  const dr = await idOf(nameCell(page, DR));
  await expect(page.getByTestId(`entry-name-${dr}`)).toContainText("2.3", { timeout: 20_000 });
  await expect(page.getByTestId(`entry-name-${bf}`)).toContainText("2.4", { timeout: 20_000 });
  const yDr = (await page.getByTestId(`entry-name-${dr}`).boundingBox())!.y;
  const yBf = (await page.getByTestId(`entry-name-${bf}`).boundingBox())!.y;
  expect(yDr).toBeLessThan(yBf);

  // 6. Alt+Shift+Right indents it under the row above (Slab ground floor, 2.2).
  await page.getByTestId(`entry-name-${dr}`).click();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect(page.getByTestId(`entry-name-${dr}`)).toContainText("2.2.1", { timeout: 20_000 });
  await expect(page.getByTestId(`entry-name-${bf}`)).toContainText("2.3", { timeout: 20_000 });

  // 7. Drag from Drainage's link dot to Backfill's bar: Backfill comes after it.
  // A click on the row brings its bar into the chart.
  await page.getByTestId(`entry-duration-${dr}`).click();
  const dot = page.getByTestId(`gantt-link-handle-${dr}`);
  await dot.scrollIntoViewIfNeeded();
  const from = (await dot.boundingBox())!;
  const row = page.getByTestId(`gantt-bar-${bf}`);
  const to = (await row.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, to.y + to.height / 2, { steps: 5 });
  await page.mouse.move(from.x + 60, to.y + to.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId(`entry-predecessors-${bf}`)).toHaveText("2.2, 2.2.1", { timeout: 20_000 });

  // 8. Rows copied from Excel, pasted into the new-task row, become tasks.
  await paste(page.getByTestId("entry-new-name"), `${HR}\t2d\n${PT}\t4d\t\t\t2.4\n`);
  const hr = await idOf(nameCell(page, HR));
  const pt = await idOf(nameCell(page, PT));
  await expect(page.getByTestId(`entry-duration-${hr}`)).toHaveText("2d", { timeout: 20_000 });
  await expect(page.getByTestId(`entry-duration-${pt}`)).toHaveText("4d");
  await expect(page.getByTestId(`entry-predecessors-${pt}`)).toHaveText("2.4");

  // 9. Ctrl+Delete deletes a row; undo brings it back.
  await page.getByTestId(`entry-name-${hr}`).click();
  await page.keyboard.press("Control+Delete");
  await expect(page.getByTestId(`entry-name-${hr}`)).toHaveCount(0, { timeout: 20_000 });
  await expect(status).not.toHaveText("Saving…", { timeout: 20_000 });
  await page.getByTestId(`entry-name-${pt}`).click();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId(`entry-name-${hr}`)).toBeVisible({ timeout: 20_000 });

  // 10. Off again: the usual table is back, with the new tasks in it.
  await toggle.click();
  await expect(page.getByTestId("gantt-table-pane")).not.toHaveAttribute("data-entry", "on");
  await expect(page.getByTestId(`gantt-row-${pt}`)).toBeVisible();
});
