/**
 * Task usage grid (timephased work):
 * - one crew at TT$100/h on a two-week task;
 * - Task usage at week zoom shows the crew's hours per week, work and cost;
 * - typing a bigger number into a week cell spreads it over that week's
 *   working days, and the saved assignment's work and cost go up with it;
 * - Reset to contour clears the typed days; a back-loaded contour moves
 *   hours into the second week and keeps the total.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/usage-grid.spec.ts
 */
import { expect, test, type Locator, type Page, type Response } from "@playwright/test";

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

const num = async (loc: Locator, attr: string) => Number(await loc.getAttribute(attr));

test("typing a week of hours and choosing a contour in Task usage", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `UG${Date.now().toString().slice(-6)}`;
  const mon = mondayAhead();
  const week1 = iso(mon);
  const week2 = iso(mon, 7);

  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(["ID,Name,WBS,Start,Finish,%,Predecessors", `1,${stamp} Fit out,1,${week1},${iso(mon, 11)},0,`].join("\n")),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // A crew at TT$100/h.
  await pressTool(page, "schedule-resources-open");
  const resources = page.getByTestId("resources-drawer");
  await expect(resources).toBeVisible();
  await resources.getByTestId("resource-add").click();
  const form = resources.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(`${stamp} Crew`);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await resources.getByRole("button", { name: `Edit ${stamp} Crew` }).click();
  const edit = resources.locator('[data-testid^="resource-form-"]').first();
  await edit.getByLabel("Standard rate").fill("100");
  await edit.getByRole("button", { name: "Save resource" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  // On the task, keeping its duration (hours = working days × 8).
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: `${stamp} Fit out` }).first().getAttribute("href");
  await page.goto(href!);
  const editor = page.getByRole("dialog", { name: `${stamp} Fit out` }).getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.getByLabel("Add a resource").selectOption({ label: `${stamp} Crew` });
  await editor.getByTestId("effort-save").click();
  await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });

  // Task usage, by week.
  await page.goto(`/projects/${projectId}/schedule`);
  await pressDisplay(page, "gantt-usage-task");
  await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Week" }).click();
  const grid = page.getByTestId("usage-grid");
  await expect(grid).toBeVisible({ timeout: 30_000 });
  await expect(grid).toHaveAttribute("data-usage-grain", "week");
  const row = grid.locator('[data-testid^="usage-row-a:"]', { hasText: `${stamp} Crew` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const rowId = (await row.getAttribute("data-testid"))!.replace("usage-row-", "");
  const assignmentId = rowId.slice(2);
  const work = grid.getByTestId(`usage-work-${assignmentId}`);
  const cost = grid.getByTestId(`usage-cost-${assignmentId}`);
  const cell1 = grid.getByTestId(`usage-cell-${rowId}-${week1}`);
  const cell2 = grid.getByTestId(`usage-cell-${rowId}-${week2}`);

  const work0 = await num(work, "data-hours");
  expect(work0).toBeGreaterThanOrEqual(64);
  expect(await num(cost, "data-cost")).toBeCloseTo(work0 * 100, 2);
  const week1Hours = await num(cell1, "data-hours");
  expect(week1Hours + (await num(cell2, "data-hours"))).toBeCloseTo(work0, 2);
  await page.screenshot({ path: "test-results/usage-grid-1-weeks.png" });

  // Ten more hours in the first week.
  await cell1.click();
  const input = grid.getByTestId("usage-cell-input");
  await expect(input).toBeVisible();
  await input.fill(String(week1Hours + 10));
  await input.press("Enter");
  await expect(grid.getByTestId("usage-pending")).toBeVisible();
  await expect(cell1).toHaveAttribute("data-hours", String(week1Hours + 10));
  await expect(work).toHaveAttribute("data-hours", String(work0 + 10));
  await grid.getByTestId("usage-save").click();
  await expect(grid.getByTestId("usage-pending")).toBeHidden({ timeout: 30_000 });

  // Saved: the assignment's work and cost went up, and stay up after a reload.
  await page.reload();
  await pressDisplay(page, "gantt-usage-task");
  await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Week" }).click();
  await expect(cell1).toHaveAttribute("data-hours", String(week1Hours + 10), { timeout: 30_000 });
  await expect(work).toHaveAttribute("data-hours", String(work0 + 10));
  expect(await num(cost, "data-cost")).toBeCloseTo((work0 + 10) * 100, 2);
  await page.screenshot({ path: "test-results/usage-grid-2-week-typed.png" });

  // Reset to contour: the typed days go, the hours spread flat again.
  await grid.getByTestId(`usage-reset-${assignmentId}`).click();
  await expect(grid.getByTestId(`usage-reset-${assignmentId}`)).toBeHidden({ timeout: 30_000 });
  const total = await num(work, "data-hours");
  expect(total).toBeCloseTo(work0 + 10, 2);
  const flat1 = await num(cell1, "data-hours");
  const flat2 = await num(cell2, "data-hours");

  // Back loaded: the second week carries more, the total stays.
  await grid.getByTestId(`usage-contour-${assignmentId}`).selectOption("back_loaded");
  await expect(cell1).not.toHaveAttribute("data-hours", String(flat1), { timeout: 30_000 });
  const back1 = await num(cell1, "data-hours");
  const back2 = await num(cell2, "data-hours");
  expect(back1).toBeLessThan(flat1);
  expect(back2).toBeGreaterThan(flat2);
  expect(back2).toBeGreaterThan(back1 * 2);
  expect(back1 + back2).toBeCloseTo(total, 1);
  await expect(work).toHaveAttribute("data-hours", String(total));
  expect(await num(cost, "data-cost")).toBeCloseTo(total * 100, 2);
  await page.screenshot({ path: "test-results/usage-grid-3-back-loaded.png" });
  await expect(grid).toContainText("work assignment");

  // Back to the Gantt and to Task usage again: the browser's copy is still
  // current, so the server only confirms its revision (no payload) and the
  // grid shows the same hours (Orion audit: a 2.35 MB payload and half a
  // second of calculation each time before).
  const answers: string[] = [];
  const onResponse = async (res: Response) => {
    if (!res.request().headers()["next-action"]) return;
    const body = await res.text().catch(() => "");
    if (body.includes('"revision"')) answers.push(body);
  };
  page.on("response", onResponse);
  await pressDisplay(page, "gantt-usage-gantt");
  await pressDisplay(page, "gantt-usage-task");
  await expect(work).toHaveAttribute("data-hours", String(total), { timeout: 30_000 });
  await expect.poll(() => answers.length, { timeout: 30_000 }).toBeGreaterThan(0);
  const answer = answers.at(-1)!;
  if (!answer.includes('"revision":null')) {
    expect(answer).toContain('"unchanged":true');
    expect(answer.length).toBeLessThan(2_000);
  }
  // A change since (contour back to flat) sends the data again.
  answers.length = 0;
  await grid.getByTestId(`usage-contour-${assignmentId}`).selectOption("flat");
  await expect(cell1).toHaveAttribute("data-hours", String(flat1), { timeout: 30_000 });
  await pressDisplay(page, "gantt-usage-gantt");
  await pressDisplay(page, "gantt-usage-task");
  await expect(cell1).toHaveAttribute("data-hours", String(flat1), { timeout: 30_000 });
  await expect.poll(() => answers.length, { timeout: 30_000 }).toBeGreaterThan(0);
  // The reload after the change brought new data, not "unchanged".
  expect(answers[0]).not.toContain('"unchanged":true');
  page.off("response", onResponse);
});
