/**
 * Automatic scheduling per task (1.23):
 * - a manual task whose dates break its link shows a warning on its bar;
 * - Switch to automatic for two linked tasks previews the move on the Gantt
 *   (what-if overlay) with its reason, then Apply switches them;
 * - lengthening the predecessor moves its automatic successor, with the
 *   reason in the successor's date history and an audit row;
 * - Respect links moves the manual task to where its link allows.
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3011 DOCKER_NETWORK=host scripts/e2e-docker.sh e2e/auto-scheduling.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressDisplay, pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

const HOLIDAYS = new Set(["01-01", "03-30", "05-30", "06-19", "08-01", "08-31", "09-24", "12-25", "12-26"]);

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

/** A Monday at least a week out with four holiday-free weeks after it. */
function quietMonday(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  for (;;) {
    let clear = true;
    for (let i = 0; i < 28 && clear; i++) if (HOLIDAYS.has(iso(d, i).slice(5))) clear = false;
    if (clear) return d;
    d.setUTCDate(d.getUTCDate() + 7);
  }
}

/**
 * Excavate (Mon–Fri) → Pour footings, which waits two days it does not need
 * to (Wed–Fri next week) → Steel fix, typed in before its predecessor
 * finishes (Mon–Tue next week): a broken link.
 */
function programme(stamp: string, mon: Date) {
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Excavate,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Pour footings,2,${iso(mon, 9)},${iso(mon, 11)},0,1`,
    `3,${stamp} Steel fix,3,${iso(mon, 7)},${iso(mon, 8)},0,2`,
  ].join("\n");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Bar aria-label "…, 14 Dec 2026 to 18 Dec 2026" → ISO dates. */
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

async function datesOf(page: Page, title: string) {
  return barDates((await bar(page, title).getAttribute("aria-label"))!);
}

async function taskId(page: Page, title: string) {
  const row = page.locator('[data-testid^="gantt-row-"]').filter({ hasText: title }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return (await row.getAttribute("data-testid"))!.replace("gantt-row-", "");
}

async function openTask(page: Page, id: string, title: string) {
  await page.getByTestId(`gantt-row-${id}`).getByRole("button", { name: title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: title });
  await expect(drawer.getByTestId("task-scheduling")).toBeVisible({ timeout: 30_000 });
  return drawer;
}

async function closeTask(drawer: Locator) {
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
}

test("switch linked tasks to automatic, see them follow, and respect a manual task's link", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `AS${Date.now().toString().slice(-6)}`;
  const A = `${stamp} Excavate`;
  const B = `${stamp} Pour footings`;
  const C = `${stamp} Steel fix`;
  const mon = quietMonday();

  // A fresh project from a CSV import.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(programme(stamp, mon)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  await page.goto(`/projects/${projectId}/schedule?zoom=day`);
  const aId = await taskId(page, A);
  const bId = await taskId(page, B);
  const cId = await taskId(page, C);
  expect(await datesOf(page, B)).toEqual({ start: iso(mon, 9), end: iso(mon, 11) });

  // The Mode column: every imported task is manual (a pin).
  await expect(async () => {
    await pressDisplay(page, "gantt-show-menu");
    await page.locator('[data-gantt-column-toggle="mode"]').click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("gantt-table-head")).toHaveAttribute("data-gantt-columns", /^mode /);
  for (const id of [aId, bId, cId]) {
    await expect(page.getByTestId(`gantt-mode-${id}`)).toHaveAttribute("data-mode", "manual");
  }
  // Steel fix starts before Pour footings finishes: a warning on its bar.
  const cWarning = page.getByTestId(`gantt-link-warning-${cId}`);
  await expect(cWarning).toBeVisible({ timeout: 20_000 });
  await expect(cWarning).toHaveAttribute("aria-label", new RegExp(`before '${B}' finishes`));
  await expect(page.getByTestId(`gantt-link-warning-${bId}`)).toHaveCount(0);
  await page.screenshot({ path: "test-results/auto-scheduling-1-manual.png" });

  // Switch to automatic: just Excavate and Pour footings, previewed.
  await expect(async () => {
    await pressTool(page, "gantt-switch-auto");
    await expect(page.getByTestId("switch-auto-dialog")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const dialog = page.getByTestId("switch-auto-dialog");
  await dialog.getByTestId("switch-auto-scope-some").check();
  await dialog.getByTestId(`switch-auto-pick-${aId}`).check();
  await dialog.getByTestId(`switch-auto-pick-${bId}`).check();
  await expect(dialog.getByTestId("switch-auto-keep-starts")).toBeChecked();
  await expect(dialog.getByTestId("switch-auto-default-manual")).toBeChecked();
  await page.screenshot({ path: "test-results/auto-scheduling-2-options.png" });
  await dialog.getByTestId("switch-auto-preview").click();
  const moves = dialog.getByTestId("switch-auto-moves");
  await expect(moves).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByTestId("switch-auto-headline")).toHaveText("2 tasks become automatic · 1 task moves");
  const bMove = moves.locator(`[data-switch-move="${bId}"]`);
  await expect(bMove).toContainText(`Moved 2 working days earlier: '${A}' finishes`);
  await expect(moves.locator(`[data-switch-move="${cId}"]`)).toHaveCount(0);
  await expect(dialog.getByTestId("switch-auto-anchored")).toContainText(A);
  await page.screenshot({ path: "test-results/auto-scheduling-3-preview.png" });

  // On the Gantt: the overlay shows the earlier dates; stored dates unchanged.
  await dialog.getByTestId("switch-auto-show-gantt").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId(`gantt-whatif-overlay-${bId}`)).toBeVisible({ timeout: 20_000 });
  expect(await datesOf(page, B)).toEqual({ start: iso(mon, 9), end: iso(mon, 11) });
  await page.screenshot({ path: "test-results/auto-scheduling-4-overlay.png" });

  // Back to the preview, and apply.
  await pressTool(page, "gantt-switch-auto");
  await expect(dialog.getByTestId("switch-auto-moves")).toBeVisible();
  await dialog.getByTestId("switch-auto-apply").click();
  await expect(page.getByText(/2 tasks now automatic, 1 task moved/)).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();
  await expect.poll(() => datesOf(page, B), { timeout: 20_000 }).toEqual({ start: iso(mon, 7), end: iso(mon, 9) });
  await expect(page.getByTestId(`gantt-mode-${aId}`)).toHaveAttribute("data-mode", "auto");
  await expect(page.getByTestId(`gantt-mode-${bId}`)).toHaveAttribute("data-mode", "auto");
  await expect(page.getByTestId(`gantt-mode-${cId}`)).toHaveAttribute("data-mode", "manual");
  // Manual bars get square ends once the project schedules tasks automatically.
  await expect(page.getByTestId(`gantt-manual-end-${cId}`)).toBeAttached();
  await expect(page.getByTestId(`gantt-manual-end-${bId}`)).toHaveCount(0);
  await expect(page.getByTestId(`gantt-whatif-overlay-${bId}`)).toHaveCount(0);
  await page.screenshot({ path: "test-results/auto-scheduling-5-applied.png" });

  // Excavate takes two days longer: Pour footings follows by itself.
  const aDrawer = await openTask(page, aId, A);
  await expect(aDrawer.getByTestId("task-schedule-mode")).toHaveValue("auto");
  // Nothing comes before it: it kept its start as "Start no earlier than".
  await expect(aDrawer.getByTestId("task-schedule-held")).toContainText("Starts no earlier than");
  await aDrawer.getByRole("button", { name: "Edit dates" }).click();
  await aDrawer.getByLabel("Due date").fill(iso(mon, 8));
  await aDrawer.getByLabel("Reason for date change").fill("Rock found at 1.2 m");
  await aDrawer.getByRole("button", { name: "Save dates" }).click();
  await expect(aDrawer.getByRole("button", { name: "Edit dates" })).toBeVisible({ timeout: 30_000 });
  await closeTask(aDrawer);
  await expect.poll(() => datesOf(page, A), { timeout: 20_000 }).toEqual({ start: iso(mon), end: iso(mon, 8) });
  await expect.poll(() => datesOf(page, B), { timeout: 20_000 }).toEqual({ start: iso(mon, 9), end: iso(mon, 11) });
  await page.screenshot({ path: "test-results/auto-scheduling-6-followed.png" });

  // Saved, with the reason in Pour footings' date history.
  await page.reload();
  await expect.poll(() => datesOf(page, B), { timeout: 30_000 }).toEqual({ start: iso(mon, 9), end: iso(mon, 11) });
  const bDrawer = await openTask(page, bId, B);
  await expect(
    bDrawer
      .locator("#task-schedule")
      .getByText(new RegExp(`Moved 2 working days later: '${A}' finishes .* \\(after the dates of '${A}' changed\\)`))
      .first()
  ).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/auto-scheduling-7-history.png" });
  await closeTask(bDrawer);

  // Steel fix is still manual and still breaks its link: Respect links fixes it.
  await expect(cWarning).toBeVisible({ timeout: 20_000 });
  const cDrawer = await openTask(page, cId, C);
  const warning = cDrawer.getByTestId("task-link-warning");
  await expect(warning).toContainText(`before '${B}' finishes`, { timeout: 20_000 });
  await page.screenshot({ path: "test-results/auto-scheduling-8-warning.png" });
  await warning.getByTestId("task-respect-links").click();
  await expect(cDrawer.getByTestId("task-schedule-note")).toContainText("Moved to where its links allow");
  await expect(warning).toBeHidden();
  await closeTask(cDrawer);
  await expect.poll(() => datesOf(page, C), { timeout: 20_000 }).toEqual({ start: iso(mon, 14), end: iso(mon, 15) });
  await expect(cWarning).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId(`gantt-mode-${cId}`)).toHaveAttribute("data-mode", "manual");
  await page.screenshot({ path: "test-results/auto-scheduling-9-respected.png" });

  // The audit log: Pour footings' move by automatic scheduling, and the reason.
  await page.goto(`/settings/audit?project=${projectId}&action=task.dates_changed`);
  const row = page.locator("tr", { hasText: B }).filter({ hasText: "task.dates_changed" });
  await expect(row.first()).toBeVisible({ timeout: 30_000 });
  // The switch moved it earlier, then Excavate's change moved it later.
  await expect(row).toHaveCount(2);
  const q = encodeURIComponent(`after the dates of '${A}' changed`);
  await page.goto(`/settings/audit?project=${projectId}&action=task_date_change.create&q=${q}`);
  await expect(page.locator("tr", { hasText: "task_date_change.create" })).toHaveCount(1, { timeout: 30_000 });
  await page.screenshot({ path: "test-results/auto-scheduling-10-audit.png", fullPage: true });
});
