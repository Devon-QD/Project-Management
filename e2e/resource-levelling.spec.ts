/**
 * Resource levelling with a preview:
 * - two pours share one crane crew in the same week;
 * - Level resources → "Only within float" previews the moves on the Gantt
 *   (what-if overlay), each with a plain reason, finish date unchanged;
 * - Apply moves the bars through the audited date change: the task's date
 *   history and the audit log both carry the levelling reason.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/resource-levelling.spec.ts
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

import { pressTool } from "./schedule-menus";

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Next Monday at least a week out. */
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

/**
 * Pour L1 and Pour L2 both need the crane in week 1. Fit-out follows L1 to
 * the finish (so L1 has no float); stripping follows L2 a week later.
 */
function programme(stamp: string) {
  const mon = mondayAhead();
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Pour slab L1,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Pour slab L2,2,${iso(mon)},${iso(mon, 4)},0,`,
    `3,${stamp} Strip forms L2,3,${iso(mon, 7)},${iso(mon, 8)},0,2`,
    `4,${stamp} Fit-out,4,${iso(mon, 7)},${iso(mon, 32)},0,1`,
  ].join("\n");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Bar aria-label "…, 14 Dec 2026 to 18 Dec 2026" → day numbers. */
function barDates(label: string) {
  const m = label.match(/(\d{1,2}) (\w{3}) (\d{4}) to (\d{1,2}) (\w{3}) (\d{4})/);
  if (!m) throw new Error(`no dates in "${label}"`);
  const d = (dd: string, mon: string, y: string) => Date.UTC(+y, MONTHS.indexOf(mon), +dd) / 86_400_000;
  return { start: d(m[1]!, m[2]!, m[3]!), end: d(m[4]!, m[5]!, m[6]!) };
}

/** The Gantt bar (role=button) whose label starts with the task title. */
function bar(page: Page, title: string): Locator {
  return page.locator(`[role="button"][aria-label^="${title}:"]`).first();
}

async function assignCrew(page: Page, projectId: string, title: string, crew: string) {
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: title }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: title });
  const editor = drawer.getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.getByLabel("Add a resource").selectOption({ label: crew });
  await expect(editor.locator("tr", { hasText: crew })).toBeVisible();
  await editor.getByTestId("effort-save").click();
  await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });
}

/**
 * Admin view of the audit log. Each applied move has a task.dates_changed row
 * (before → after dates, who, when) and an audited date-history record
 * (task_date_change.create) whose label is the levelling reason.
 */
async function auditRows(browser: Browser, projectId: string, moved: { title: string; to: string }[]) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(
    page,
    process.env.E2E_ADMIN_EMAIL ?? "admin@pm-tu.local",
    process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_PASSWORD ?? "Password123!"
  );
  await page.goto(`/settings/audit?project=${projectId}&action=task.dates_changed`);
  for (const { title, to } of moved) {
    const row = page.locator("tr", { hasText: title }).filter({ hasText: "task.dates_changed" });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await row.getByRole("button", { name: "Show details" }).click();
    await expect(page.getByRole("row", { name: new RegExp(`^start_date \\S+ ${to}$`) })).toBeVisible();
  }
  await page.screenshot({ path: "test-results/resource-levelling-4-audit.png", fullPage: true });

  const q = encodeURIComponent("Resource levelling: Delayed");
  await page.goto(`/settings/audit?project=${projectId}&action=task_date_change.create&q=${q}`);
  await expect(page.locator("tr", { hasText: "task_date_change.create" })).toHaveCount(moved.length, {
    timeout: 30_000,
  });
  await context.close();
}

test("preview levelling on the Gantt, apply it, and find every move audited", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page, process.env.E2E_EMAIL ?? "pm@pm-tu.local", process.env.E2E_PASSWORD ?? "Password123!");
  const stamp = `LV${Date.now().toString().slice(-6)}`;
  const L1 = `${stamp} Pour slab L1`;
  const L2 = `${stamp} Pour slab L2`;
  const strip = `${stamp} Strip forms L2`;
  const crew = `${stamp} Crane crew`;

  // A fresh project from a CSV import.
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
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // One crane crew at 100%.
  await pressTool(page, "schedule-resources-open");
  const drawer = page.getByTestId("resources-drawer");
  await drawer.getByTestId("resource-add").click();
  const form = drawer.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(crew);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  // Both pours need it.
  await assignCrew(page, projectId, L1, crew);
  await assignCrew(page, projectId, L2, crew);

  await page.goto(`/projects/${projectId}/schedule?zoom=day`);
  const l2Before = barDates((await bar(page, L2).getAttribute("aria-label"))!);
  const stripBefore = barDates((await bar(page, strip).getAttribute("aria-label"))!);

  // Resources → Level resources: crew is over-booked, the button leads.
  await pressTool(page, "schedule-resources-open");
  await expect(page.getByTestId("resources-drawer").locator("[data-resource-row]", { hasText: crew })).toContainText("200%");
  await page.getByTestId("level-resources-open").click();
  const dialog = page.getByTestId("level-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/Only within float/)).toBeChecked();
  await expect(page.getByTestId("resources-drawer")).toBeHidden();
  await page.screenshot({ path: "test-results/resource-levelling-1-options.png" });
  await dialog.getByTestId("level-preview").click();

  // The preview: L2 waits for the crew, stripping follows L2, finish unchanged.
  const moves = dialog.getByTestId("level-moves");
  await expect(moves).toBeVisible({ timeout: 30_000 });
  await expect(moves.locator("[data-level-move]")).toHaveCount(2);
  // The row whose Task cell is this title (reasons name other tasks too).
  const moveRow = (title: string) =>
    moves.locator("[data-level-move]").filter({ has: page.locator("td:first-child", { hasText: title }) });
  const l2Row = moveRow(L2);
  await expect(l2Row).toContainText(`Crane crew busy on '${L1}'`);
  await expect(moveRow(strip)).toContainText(`waits for '${L2}', which moved`);
  await expect(moveRow(L1)).toHaveCount(0);
  await expect(dialog.getByTestId("level-finish")).toContainText("Finish date unchanged");
  await expect(dialog.getByText(/over on \d+ days? → none/)).toBeVisible();
  const l2Id = (await l2Row.getAttribute("data-level-move"))!;
  await page.screenshot({ path: "test-results/resource-levelling-2-preview.png" });

  // Look at the Gantt: the what-if overlay shows the levelled bars; stored dates unchanged.
  await dialog.getByTestId("level-show-gantt").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId(`gantt-whatif-overlay-${l2Id}`)).toBeVisible({ timeout: 20_000 });
  expect(barDates((await bar(page, L2).getAttribute("aria-label"))!)).toEqual(l2Before);
  await page.screenshot({ path: "test-results/resource-levelling-3-overlay.png" });

  // Back to the preview from the drawer, and apply.
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-pending").getByRole("button", { name: "Review" }).click();
  await expect(dialog.getByTestId("level-moves")).toBeVisible();
  await dialog.getByTestId("level-apply").click();
  await expect(page.getByText(/Moved 2 tasks/)).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();

  // Bars moved: L2 starts after L1 ends; stripping still follows L2.
  await expect
    .poll(async () => barDates((await bar(page, L2).getAttribute("aria-label"))!).start, { timeout: 20_000 })
    .toBeGreaterThan(l2Before.start);
  const l1 = barDates((await bar(page, L1).getAttribute("aria-label"))!);
  const l2 = barDates((await bar(page, L2).getAttribute("aria-label"))!);
  const stripAfter = barDates((await bar(page, strip).getAttribute("aria-label"))!);
  expect(l2.start).toBeGreaterThan(l1.end);
  expect(stripAfter.start).toBeGreaterThan(l2.end);
  expect(stripAfter.start).toBeGreaterThan(stripBefore.start);
  await expect(page.getByTestId(`gantt-whatif-overlay-${l2Id}`)).toHaveCount(0);

  // Saved, not just on screen.
  await page.reload();
  await expect
    .poll(async () => barDates((await bar(page, L2).getAttribute("aria-label"))!).start, { timeout: 20_000 })
    .toBe(l2.start);

  // The task's date history carries the reason.
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: L2 }).first().getAttribute("href");
  await page.goto(href!);
  const taskDrawer = page.getByRole("dialog", { name: L2 });
  await expect(taskDrawer.locator("#task-schedule").getByText(/Resource levelling: Delayed \d+ working days?: \S+ Crane crew busy on/)).toBeVisible({
    timeout: 30_000,
  });

  // And the audit log has a dates_changed row per move, with the reason.
  const isoDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);
  await auditRows(browser, projectId, [
    { title: L2, to: isoDay(l2.start) },
    { title: strip, to: isoDay(stripAfter.start) },
  ]);
});
