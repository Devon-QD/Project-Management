/**
 * Split tasks (1.19.0):
 * - right-click a bar on the Gantt → Split here: the bar shows two pieces
 *   joined by a dotted pause, and the pause says when it is;
 * - Task usage leaves the pause empty and keeps the assignment's hours;
 * - Level resources with "Let levelling split tasks" on: a task whose crew is
 *   busy partway through pauses on those days instead of starting later; the
 *   what-if overlay shows the pieces, and Apply stores them.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/task-split.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressDisplay, pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** A Monday at least three weeks out, clear of the year-end holidays. */
function mondayAhead(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 21);
  while (d.getUTCDay() !== 1 || (d.getUTCMonth() === 11 && d.getUTCDate() > 10) || (d.getUTCMonth() === 0 && d.getUTCDate() < 5)) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d;
}

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Bar aria-label "…, 11 Jan 2027 to 18 Jan 2027" → ISO days. */
function barDates(label: string) {
  const m = label.match(/(\d{1,2}) (\w{3}) (\d{4}) to (\d{1,2}) (\w{3}) (\d{4})/);
  if (!m) throw new Error(`no dates in "${label}"`);
  const d = (dd: string, mon: string, y: string) =>
    new Date(Date.UTC(+y, MONTHS.indexOf(mon), +dd)).toISOString().slice(0, 10);
  return { start: d(m[1]!, m[2]!, m[3]!), end: d(m[4]!, m[5]!, m[6]!) };
}

/** The Gantt bar (role=button) whose label starts with the task title. */
function bar(page: Page, title: string): Locator {
  return page.locator(`[role="button"][aria-label^="${title}:"]`).first();
}

async function taskIdOf(barLoc: Locator) {
  const handle = barLoc.locator('[data-testid^="gantt-handle-start-"]');
  return (await handle.getAttribute("data-testid"))!.replace("gantt-handle-start-", "");
}

/** Wait for the next server action (POST with a Next-Action header) to finish. */
function serverAction(page: Page) {
  return page.waitForResponse((r) => r.request().method() === "POST" && Boolean(r.request().headers()["next-action"]), {
    timeout: 30_000,
  });
}

async function addResource(page: Page, name: string) {
  const drawer = page.getByTestId("resources-drawer");
  await drawer.getByTestId("resource-add").click();
  const form = drawer.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(name);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
}

async function assign(page: Page, projectId: string, title: string, resource: string) {
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: title }).first().getAttribute("href");
  await page.goto(href!);
  const editor = page.getByRole("dialog", { name: title }).getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.getByLabel("Add a resource").selectOption({ label: resource });
  await expect(editor.locator("tr", { hasText: resource })).toBeVisible();
  await editor.getByTestId("effort-save").click();
  await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });
}

test("split a bar, see no hours in the pause, then let levelling split a task", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `SP${Date.now().toString().slice(-6)}`;
  const FIT = `${stamp} Fit out`;
  const FRAME = `${stamp} Frame walls`;
  const SLAB = `${stamp} Pour slab L2`;
  const fitter = `${stamp} Fitter`;
  const crew = `${stamp} Crane crew`;
  const mon = mondayAhead();

  // Fit out: Mon–Fri. Frame walls: Mon – Wed of the next week (8 working
  // days). The slab must start on Wednesday and needs the crane crew Wed–Thu.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "ID,Name,WBS,Start,Finish,%,Predecessors,Constraint,Constraint Date",
        `1,${FIT},1,${iso(mon)},${iso(mon, 4)},0,,,`,
        `2,${FRAME},2,${iso(mon)},${iso(mon, 9)},0,,,`,
        `3,${SLAB},3,${iso(mon, 2)},${iso(mon, 3)},0,,MSO,${iso(mon, 2)}`,
      ].join("\n")
    ),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  await expect(async () => {
    await pressTool(page, "schedule-resources-open");
    await expect(page.getByTestId("resources-drawer")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await addResource(page, fitter);
  await addResource(page, crew);
  await page.keyboard.press("Escape");
  await assign(page, projectId, FIT, fitter);
  await assign(page, projectId, FRAME, crew);
  await assign(page, projectId, SLAB, crew);

  // ---- Split Fit out on Wednesday from the bar's menu.
  await page.goto(`/projects/${projectId}/schedule?zoom=day`);
  const fit = bar(page, FIT);
  await expect(fit).toBeVisible({ timeout: 30_000 });
  const fitId = await taskIdOf(fit);
  const box = (await fit.boundingBox())!;
  const dayPx = box.width / 5;
  const menu = page.getByTestId("gantt-bar-menu");
  await expect(async () => {
    await fit.click({ button: "right", position: { x: dayPx * 2.5, y: box.height / 2 } });
    await expect(menu).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(menu.getByTestId("gantt-menu-split")).toBeEnabled();
  // The chart moving by itself (a late layout change just after a load)
  // leaves the menu open; it keeps the day it was opened on (1.45.1).
  await page
    .getByTestId("gantt-chart-pane")
    .first()
    .evaluate((el) => {
      el.scrollLeft = el.scrollLeft > 40 ? el.scrollLeft - 40 : el.scrollLeft + 40;
    });
  await page.waitForTimeout(250);
  await expect(menu).toBeVisible();
  await page.screenshot({ path: "test-results/task-split-1-menu.png" });
  const splitSaved = serverAction(page);
  await menu.getByTestId("gantt-menu-split").click();
  await splitSaved;

  // Two pieces with a dotted pause on Wednesday; the work moves to next Monday.
  const pause = page.getByTestId(`gantt-pause-${fitId}-1`);
  await expect(pause).toBeVisible({ timeout: 30_000 });
  await expect(pause).toHaveAttribute("title", /^Paused \d{1,2} \w{3}$/);
  await expect(page.getByTestId(`gantt-piece-${fitId}-1`)).toBeVisible();
  await expect(fit).toHaveAttribute("aria-label", /split in 2 pieces/);
  expect(barDates((await fit.getAttribute("aria-label"))!)).toEqual({ start: iso(mon), end: iso(mon, 7) });
  await page.screenshot({ path: "test-results/task-split-2-pieces.png" });

  // ---- Task usage by day: nothing on the pause, 8 h on the days either side.
  await pressDisplay(page, "gantt-usage-task");
  const grid = page.getByTestId("usage-grid");
  await expect(grid).toBeVisible({ timeout: 30_000 });
  await expect(grid).toHaveAttribute("data-usage-grain", "day");
  const row = grid.locator('[data-testid^="usage-row-a:"]', { hasText: fitter });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const rowId = (await row.getAttribute("data-testid"))!.replace("usage-row-", "");
  const cell = (day: string) => grid.getByTestId(`usage-cell-${rowId}-${day}`);
  await expect(cell(iso(mon, 2))).toHaveAttribute("data-hours", "0");
  await expect(cell(iso(mon, 1))).toHaveAttribute("data-hours", "8");
  await expect(cell(iso(mon, 3))).toHaveAttribute("data-hours", "8");
  await expect(cell(iso(mon, 7))).toHaveAttribute("data-hours", "8");
  // The work is unchanged: five days of 8 h, none of them Wednesday.
  await expect(grid.getByTestId(`usage-work-${rowId.slice(2)}`)).toHaveAttribute("data-hours", "40");
  await page.screenshot({ path: "test-results/task-split-3-usage.png" });
  await pressDisplay(page, "gantt-usage-gantt");

  // ---- Level resources, letting levelling split tasks.
  const frame = bar(page, FRAME);
  await expect(frame).toBeVisible({ timeout: 30_000 });
  const frameId = await taskIdOf(frame);
  const frameBefore = barDates((await frame.getAttribute("aria-label"))!);
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-resources-open").click();
  const dialog = page.getByTestId("level-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/Allow the finish to move/).check();
  await expect(dialog.getByTestId("level-split")).not.toBeChecked();
  await dialog.getByTestId("level-split").check();
  await dialog.getByTestId("level-preview").click();

  const moves = dialog.getByTestId("level-moves");
  await expect(moves).toBeVisible({ timeout: 30_000 });
  const frameRow = moves.locator(`[data-level-move="${frameId}"]`);
  await expect(frameRow).toBeVisible();
  await expect(frameRow.getByTestId("level-move-pauses")).toContainText(`Crane crew on '${SLAB}'`);
  await expect(frameRow).toContainText(/Paused \d{1,2}–\d{1,2} \w{3}/);
  // Only Frame walls moves: the slab is pinned by its constraint. (Not a
  // hasText filter: the Frame walls row names the slab in its pause reason.)
  await expect(moves.locator("[data-level-move]")).toHaveCount(1);
  await page.screenshot({ path: "test-results/task-split-4-preview.png" });

  // The what-if overlay shows the pieces; the stored dates have not moved.
  await dialog.getByTestId("level-show-gantt").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId(`gantt-whatif-piece-${frameId}-1`)).toBeVisible({ timeout: 20_000 });
  expect(barDates((await frame.getAttribute("aria-label"))!)).toEqual(frameBefore);
  await page.screenshot({ path: "test-results/task-split-5-overlay.png" });

  // Apply.
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-pending").getByRole("button", { name: "Review" }).click();
  await expect(dialog.getByTestId("level-moves")).toBeVisible();
  const applied = serverAction(page);
  await dialog.getByTestId("level-apply").click();
  await applied;
  await expect(page.getByText(/Moved 1 task/)).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();

  // Frame walls keeps its start, pauses Wed–Thu for the slab, and finishes later.
  const framePause = page.getByTestId(`gantt-pause-${frameId}-1`);
  await expect(framePause).toBeVisible({ timeout: 30_000 });
  await expect(framePause).toHaveAttribute("title", new RegExp(`Crane crew on '${SLAB}'`));
  const after = barDates((await frame.getAttribute("aria-label"))!);
  expect(after.start).toBe(frameBefore.start);
  expect(after.end > frameBefore.end).toBe(true);
  await page.screenshot({ path: "test-results/task-split-6-applied.png" });

  // Still split after a reload.
  await page.reload();
  await expect(page.getByTestId(`gantt-pause-${frameId}-1`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(`gantt-pause-${fitId}-1`)).toBeVisible();
});
