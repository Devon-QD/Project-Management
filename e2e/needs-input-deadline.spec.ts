/**
 * 1.19.1, as the people who use it:
 * - Kevin (Project Manager) assigns himself a task and gives it a deadline of
 *   today in the drawer; Inbox → Needs my input lists it as a deadline coming
 *   up, saying how the task stands; Acknowledge sets it aside, also after a
 *   reload;
 * - Settings → Cost codes shows no Add form to Kevin (he cannot manage the
 *   org-wide list), and Anya (Admin) adds a code there.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/needs-input-deadline.spec.ts
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const KEVIN = { email: process.env.E2E_EMAIL ?? "pm@pm-tu.local", name: "Kevin Ramdial" };
const ANYA = { email: process.env.E2E_EMAIL_B ?? "admin@pm-tu.local", name: "Anya Admin" };
const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!";

async function signIn(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  return page;
}

/** Today in Trinidad and Tobago (UTC−4 all year). */
function todayTT() {
  return new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
}

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

/** Next Monday at least a week out: the task is planned in the future. */
function mondayAhead(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

test("a deadline of mine shows in Needs my input; only an Admin adds cost codes", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = `DL${Date.now().toString().slice(-6)}`;
  const mon = mondayAhead();
  const kevin = await signIn(browser, KEVIN.email);

  // ---- Kevin: a fresh project from a CSV import.
  await kevin.goto("/projects/new");
  await kevin.getByRole("button", { name: "Import schedule" }).click();
  const wizard = kevin.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      ["ID,Name,WBS,Start,Finish,%,Predecessors", `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`].join("\n")
    ),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(kevin).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(kevin.url()).pathname.split("/")[2]!;

  // ---- Kevin: assign the task to himself and give it a deadline of today.
  await kevin.goto(`/projects/${projectId}/tasks`);
  const href = await kevin.getByRole("link", { name: `${stamp} Survey` }).first().getAttribute("href");
  await kevin.goto(href!);
  const drawer = kevin.getByRole("dialog", { name: `${stamp} Survey` });
  await expect(drawer.getByTestId("task-comment-form")).toBeVisible({ timeout: 30_000 });
  const assignee = drawer.getByRole("combobox", { name: "Assignee", exact: true });
  await expect(assignee.locator("option", { hasText: KEVIN.name })).toHaveCount(1, { timeout: 20_000 });
  const kevinId = (await assignee.locator("option", { hasText: KEVIN.name }).getAttribute("value"))!;
  // The drawer can still be hydrating: choose again until it sticks.
  await expect(async () => {
    await assignee.selectOption(kevinId);
    await expect(assignee).toHaveValue(kevinId, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const status = drawer.getByTestId("task-deadline-status");
  await expect(status).toHaveText("No deadline");
  const deadline = drawer.getByLabel("Deadline", { exact: true });
  await deadline.fill(todayTT());
  await deadline.blur();
  await expect(status).toHaveText(/Finishes \d+ working days? after its deadline/, { timeout: 20_000 });
  const statusText = (await status.textContent())!.trim();

  // ---- Kevin: Inbox → Needs my input lists it.
  await kevin.goto("/inbox?tab=needs-input");
  const item = kevin.getByTestId("needs-input-item").filter({ hasText: `${stamp} Survey` });
  await expect(item).toBeVisible({ timeout: 30_000 });
  await expect(item).toHaveAttribute("data-kind", "deadline");
  await expect(item).toHaveAttribute("data-due", "due_soon");
  await expect(item).toContainText(`Deadline coming up: “${stamp} Survey”`);
  await expect(item).toContainText("Deadline today");
  await expect(item).toContainText(statusText);
  await kevin.screenshot({ path: "test-results/needs-input-deadline-1.png" });

  // Acknowledge sets it aside, and it stays aside after a reload.
  await expect(async () => {
    await item.getByTestId("needs-input-ack").click();
    await expect(item).toBeHidden({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await kevin.reload();
  await expect(kevin.getByTestId("inbox-tab-needs-input")).toHaveAttribute("aria-current", "page", {
    timeout: 30_000,
  });
  await expect(kevin.getByTestId("needs-input-item").filter({ hasText: `${stamp} Survey` })).toHaveCount(0);

  // ---- Cost codes: no Add form for Kevin; Anya adds one.
  await kevin.goto("/settings/cost-codes");
  await expect(kevin.getByRole("heading", { name: "Cost codes" })).toBeVisible({ timeout: 30_000 });
  await expect(kevin.getByPlaceholder("Code")).toHaveCount(0);
  await expect(kevin.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);

  const anya = await signIn(browser, ANYA.email);
  await anya.goto("/settings/cost-codes");
  await expect(anya.getByRole("heading", { name: "Cost codes" })).toBeVisible({ timeout: 30_000 });
  const code = `E2E-${stamp}`;
  await expect(async () => {
    await anya.getByPlaceholder("Code").fill(code);
    await anya.getByPlaceholder("Name").fill(`${stamp} Site drainage`);
    await anya.getByRole("button", { name: "Add", exact: true }).click();
    await expect(anya.getByRole("cell", { name: code })).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
  await expect(anya.getByRole("alert").filter({ hasText: /cost code/i })).toHaveCount(0);

  await kevin.context().close();
  await anya.context().close();
});
