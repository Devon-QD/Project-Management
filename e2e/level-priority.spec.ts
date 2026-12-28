/**
 * Levelling priorities and Clear levelling (1.41):
 * - two pours share one crane crew; the first gets levelling priority 1000
 *   (Do not level) in its panel, so levelling delays the other one;
 * - Apply, then Clear levelling previews the second pour going back to its
 *   dates before levelling; Apply puts it back.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/level-priority.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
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

/** Two pours in week 1; fit-out runs to week 5. */
function programme(stamp: string, mon: Date) {
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Pour L1,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Pour L2,2,${iso(mon)},${iso(mon, 4)},0,`,
    `3,${stamp} Fit-out,3,${iso(mon)},${iso(mon, 32)},0,`,
  ].join("\n");
}

async function openTask(page: Page, projectId: string, title: string) {
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: title }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: title });
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  return drawer;
}

test("priority 1000 is never levelled, and Clear levelling puts the other pour back", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `LP${Date.now().toString().slice(-6)}`;
  const mon = mondayAhead();
  const L1 = `${stamp} Pour L1`;
  const L2 = `${stamp} Pour L2`;
  const crew = `${stamp} Crane crew`;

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

  await pressTool(page, "schedule-resources-open");
  const resources = page.getByTestId("resources-drawer");
  await resources.getByTestId("resource-add").click();
  const form = resources.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(crew);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  // Both pours need the crew; L1 gets priority 1000 (Do not level).
  for (const title of [L1, L2]) {
    const drawer = await openTask(page, projectId, title);
    const editor = drawer.getByTestId("task-resources-editor");
    await expect(editor).toBeVisible({ timeout: 30_000 });
    await editor.getByLabel("Add a resource").selectOption({ label: crew });
    await editor.getByTestId("effort-save").click();
    await expect(editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });
    if (title === L1) {
      const field = drawer.getByTestId("task-level-priority");
      await expect(field).toHaveAttribute("placeholder", "500");
      await field.fill("1000");
      await field.press("Tab");
      await expect(drawer.getByTestId("task-do-not-level")).toBeVisible({ timeout: 20_000 });
    }
  }

  // Level: L1 stays (listed as priority 1000), L2 waits a week.
  await page.goto(`/projects/${projectId}/schedule`);
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-resources-open").click();
  const dialog = page.getByTestId("level-dialog");
  await expect(dialog.getByTestId("level-order")).toBeVisible();
  await dialog.getByLabel("Priority, Standard").check();
  await dialog.getByTestId("level-preview").click();
  const moves = dialog.getByTestId("level-moves");
  await expect(moves).toBeVisible({ timeout: 30_000 });
  const row = (title: string) =>
    moves.locator("[data-level-move]").filter({ has: page.locator("td:first-child", { hasText: title }) });
  await expect(row(L2)).toHaveCount(1);
  await expect(row(L1)).toHaveCount(0);
  await dialog.getByText(/Not moved: 1 protected task/).click();
  await expect(dialog.getByText("Priority 1000 (do not level)")).toBeVisible();
  await page.screenshot({ path: "test-results/level-priority-1-preview.png" });
  await dialog.getByTestId("level-apply").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // Clear levelling: L2 goes back to week 1.
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-resources-open").click();
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("level-clear").click();
  await expect(dialog.getByTestId("level-headline")).toHaveText("1 task go back", { timeout: 30_000 });
  await expect(row(L2)).toContainText("Back to its dates before levelling");
  await page.screenshot({ path: "test-results/level-priority-2-clear.png" });
  await dialog.getByTestId("level-apply").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // Its date history says why.
  const drawer = await openTask(page, projectId, L2);
  await expect(drawer.locator("#task-schedule").getByText(/Clear levelling: Back to its dates before levelling/)).toBeVisible({
    timeout: 30_000,
  });
});
