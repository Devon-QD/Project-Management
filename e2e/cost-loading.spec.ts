/**
 * Cost loading (1.7.0):
 * - a crew with a rate table (a rate change part-way through its task) and a
 *   cost code; a second crew with no code on a task that has one;
 *   (new project, so the code has no budget line yet);
 * - the budget's Schedule cost column and tile show what that costs, with
 *   the variance against the (empty) budget line;
 * - the cash-flow chart draws the scheduled cost curve.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/cost-loading.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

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

/** A demo-seed cost code (adding one needs budget.manage, which a PM lacks). */
const CODE = "03-200";
const CODE_LABEL = `${CODE} · Concrete`;

const money = (text: string) => Number(text.replace(/[^0-9.]/g, ""));

async function addResource(drawer: Locator, name: string) {
  await drawer.getByTestId("resource-add").click();
  const form = drawer.getByTestId("resource-form-new");
  await form.getByLabel("Resource name").fill(name);
  await form.getByLabel("Available percent").fill("100");
  await form.getByRole("button", { name: "Add resource" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await expect(drawer.locator("[data-resource-row]", { hasText: name })).toBeVisible();
}

async function openTask(page: Page, projectId: string, title: string) {
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: title }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: title });
  const editor = drawer.getByTestId("task-resources-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  return { drawer, editor };
}

test("rate tables and cost codes drive the budget's schedule cost and cash flow", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `CL${Date.now().toString().slice(-6)}`;
  const mon = mondayAhead();

  // Pour: two weeks; Cure: the week after.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "ID,Name,WBS,Start,Finish,%,Predecessors",
        `1,${stamp} Pour slabs,1,${iso(mon)},${iso(mon, 11)},0,`,
        `2,${stamp} Cure,2,${iso(mon, 14)},${iso(mon, 18)},0,1`,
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

  // Crew A: TT$100/h, TT$150/h from the second Monday, on Concrete.
  // Crew B: TT$50/h, no code.
  await pressTool(page, "schedule-resources-open");
  const resources = page.getByTestId("resources-drawer");
  await expect(resources).toBeVisible();
  await addResource(resources, `${stamp} Crew A`);
  await addResource(resources, `${stamp} Crew B`);

  await resources.getByRole("button", { name: `Edit ${stamp} Crew A` }).click();
  let edit = resources.locator('[data-testid^="resource-form-"]').first();
  const rates = edit.getByTestId("resource-rates");
  await expect(rates).toBeVisible();
  await expect(edit.getByLabel("Cost code")).toBeEnabled({ timeout: 20_000 });
  await rates.getByLabel("Standard rate").fill("100");
  await rates.getByTestId("rate-add").click();
  await rates.getByLabel("Rate change 1 from").fill(iso(mon, 7));
  await rates.getByLabel("Rate change 1 standard rate").fill("150");
  await edit.getByLabel("Cost code").selectOption({ label: CODE_LABEL });
  await page.screenshot({ path: "test-results/cost-loading-1-rate-table.png" });
  await edit.getByRole("button", { name: "Save resource" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });

  await resources.getByRole("button", { name: `Edit ${stamp} Crew B` }).click();
  edit = resources.locator('[data-testid^="resource-form-"]').first();
  await edit.getByLabel("Standard rate").fill("50");
  await edit.getByRole("button", { name: "Save resource" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await expect(resources.locator("[data-resource-row]", { hasText: `${stamp} Crew B` })).toContainText("50.00/h");

  // The rate table comes back as saved.
  await resources.getByRole("button", { name: `Edit ${stamp} Crew A` }).click();
  edit = resources.locator('[data-testid^="resource-form-"]').first();
  await expect(edit.locator("[data-rate-row]")).toHaveCount(2, { timeout: 20_000 });
  await expect(edit.getByLabel("Rate change 1 from")).toHaveValue(iso(mon, 7));
  await expect(edit.getByLabel("Rate change 1 standard rate")).toHaveValue("150");
  await page.keyboard.press("Escape");

  // Crew A on Pour (keep duration: hours = working days × 8).
  const pour = await openTask(page, projectId, `${stamp} Pour slabs`);
  await pour.editor.getByLabel("Add a resource").selectOption({ label: `${stamp} Crew A` });
  const pourDays = Number(await pour.editor.getByTestId("effort-duration").inputValue());
  expect(pourDays).toBeGreaterThanOrEqual(8);
  await pour.editor.getByTestId("effort-save").click();
  await expect(pour.editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });

  // Crew B on Cure, and Cure takes the cost code (Crew B has none).
  const cure = await openTask(page, projectId, `${stamp} Cure`);
  await cure.editor.getByLabel("Add a resource").selectOption({ label: `${stamp} Crew B` });
  const cureDays = Number(await cure.editor.getByTestId("effort-duration").inputValue());
  expect(cureDays).toBeGreaterThanOrEqual(3);
  await cure.editor.getByTestId("effort-save").click();
  await expect(cure.editor.getByTestId("effort-preview")).toBeHidden({ timeout: 20_000 });
  const taskCode = cure.drawer.getByLabel("Task cost code");
  await expect(taskCode).toBeEnabled({ timeout: 20_000 });
  await taskCode.selectOption({ label: CODE_LABEL });
  await expect(taskCode).toHaveValue(/.+/);
  // Saved: it survives a reload.
  await page.reload();
  await expect(page.getByRole("dialog", { name: `${stamp} Cure` }).getByLabel("Task cost code")).toHaveValue(
    await taskCode.inputValue(),
    { timeout: 30_000 }
  );

  // Budget: the code has no budget line, so its schedule cost shows on its
  // own row, all of it over budget.
  await page.goto(`/projects/${projectId}/budget`);
  const row = page.locator("tr", { hasText: CODE });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const cell = row.locator("[data-schedule-cost]");
  const cost = Number(await cell.getAttribute("data-schedule-cost"));
  const shown = (await cell.locator("span").first().textContent()) ?? "";
  expect(money(shown)).toBeCloseTo(cost, 2);
  const cureCost = cureDays * 8 * 50;
  const pourCost = cost - cureCost;
  // Some Pour hours at TT$100, the rest at TT$150 (the rate change).
  expect(pourCost).toBeGreaterThan(pourDays * 8 * 100);
  expect(pourCost).toBeLessThan(pourDays * 8 * 150);
  await expect(cell.locator('[data-schedule-variance="over"]')).toContainText("over budget");
  // The project has no other schedule cost, so the tile shows the same sum.
  await expect(page.getByTestId("budget-schedule-cost")).toContainText(shown.replace(/^[^0-9]+/, ""));
  const scheduled = page.getByTestId("cash-flow-scheduled");
  await expect(scheduled).toHaveCount(1);
  expect((await scheduled.getAttribute("d"))?.length ?? 0).toBeGreaterThan(10);
  await expect(page.getByText("Scheduled cost (resources × rates)")).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/cost-loading-2-budget.png", fullPage: true });
});
