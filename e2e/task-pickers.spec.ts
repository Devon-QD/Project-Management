/**
 * Type-to-search task pickers outside the task panel (1.47.0), on a big
 * project (Orion, 5,000 tasks) in a copy of the staging data: timesheet rows,
 * new procurement packages, purchase orders and document task links show at
 * most 50 matches and send the picked task.
 *   E2E_BIG_PROJECT_ID=<id> PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/task-pickers.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const BIG = process.env.E2E_BIG_PROJECT_ID ?? "780efd8a-c941-4bd6-9c99-fb8435b98a0e";

function addDaysIso(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
// A Monday far ahead, different on each run, so the sheet starts empty.
const WEEK = addDaysIso("2031-01-06", 7 * (Math.floor(Date.now() / 1000) % 1500));

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Type in a picker, check the list is capped, pick the first match; returns its label. */
async function pickFirst(scope: Locator, picker: Locator, query: string) {
  await picker.click();
  await picker.fill(query);
  const options = scope.getByRole("listbox").getByRole("option");
  await expect(options.first()).toBeVisible({ timeout: 15_000 });
  expect(await options.count()).toBeLessThanOrEqual(50);
  const label = ((await options.first().textContent()) ?? "").trim();
  await options.first().click();
  await expect(picker).toHaveValue(label);
  return label;
}

/** "1.2.3 · Pour slab" → "Pour slab". */
const titleOf = (label: string) => (label.includes(" · ") ? label.split(" · ").slice(1).join(" · ") : label);

test("task pickers on big projects: type to search, 50 at most, the picked task is saved", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await login(page);
  const stamp = `TP${Date.now().toString().slice(-6)}`;

  // ---- Timesheets: a row with a task.
  const res = await page.goto(`/projects/${BIG}/field/timesheets?week=${WEEK}`);
  test.skip(res?.status() === 404, "no big project in this database");
  const form = page.getByTestId("timesheet-add");
  await expect(form).toBeVisible({ timeout: 60_000 });
  await form.getByLabel("Day").selectOption(WEEK);
  await form.getByLabel("Name").fill(`${stamp} crew`);
  const label = await pickFirst(form, form.getByRole("combobox", { name: "Task" }), "a");
  await form.getByLabel("Hours", { exact: true }).fill("4");
  await form.getByRole("button", { name: "Add" }).click();
  const row = page.locator(`[data-timesheet-day="${WEEK}"] tr`, { hasText: `${stamp} crew` });
  await expect(row).toContainText(titleOf(label), { timeout: 20_000 });

  // ---- New procurement package: the task goes with the form.
  await page.goto(`/projects/${BIG}/procurement`);
  await page.getByTestId("new-package").first().click();
  const pkg = page.getByTestId("create-package-form");
  await expect(pkg).toBeVisible({ timeout: 30_000 });
  await pickFirst(pkg, pkg.getByRole("combobox", { name: "Task (optional)" }), "a");
  await expect(pkg.locator('input[name="task_id"]')).toHaveValue(/^[0-9a-f-]{36}$/);

  // ---- Purchase order dialog: the picker opens with at most 50 matches.
  await page.goto("/procurement/orders");
  await page.getByTestId("add-po").click();
  const po = page.getByRole("dialog");
  await po.getByRole("combobox", { name: "Project" }).selectOption(BIG);
  const poPicker = po.getByRole("combobox", { name: "Linked task" });
  await expect(poPicker).toBeVisible({ timeout: 30_000 });
  // The dialog's sticky footer covers the picker when it is scrolled to the
  // bottom edge, so focus it rather than click.
  await poPicker.focus();
  await poPicker.fill("a");
  const poOptions = po.getByRole("listbox").getByRole("option");
  await expect(poOptions.first()).toBeVisible({ timeout: 15_000 });
  expect(await poOptions.count()).toBeLessThanOrEqual(50);
  await page.keyboard.press("Escape");

  // ---- Documents: link a task to the first document, when there is one.
  await page.goto(`/projects/${BIG}/documents`);
  await page.waitForLoadState("networkidle");
  const docPicker = page.getByRole("combobox", { name: /^Link task for / }).first();
  if (await docPicker.count()) {
    const docForm = page.locator("form").filter({ has: docPicker });
    const doc = await pickFirst(docForm, docPicker, "a");
    await docForm.getByRole("button", { name: "Link" }).click();
    await expect(page.getByText(titleOf(doc)).first()).toBeVisible({ timeout: 20_000 });
  }
  await page.screenshot({ path: "test-results/task-pickers.png" });
});
