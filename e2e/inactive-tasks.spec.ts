/**
 * Inactive tasks (1.45), Project's Active = No:
 * - a Project XML task with <Active>0</Active> imports inactive: struck
 *   through in the Gantt, and its successor follows only its other link;
 * - the task panel's Active box turns it back on, and the successor moves
 *   after it.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/inactive-tasks.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

function projectXml(stamp: string) {
  const task = (uid: number, name: string, start: string, finish: string, days: number, active: 0 | 1, preds: number[]) => `
    <Task>
      <UID>${uid}</UID><ID>${uid}</ID><Name>${stamp} ${name}</Name><Active>${active}</Active><Manual>0</Manual>
      <WBS>${uid}</WBS><OutlineLevel>1</OutlineLevel>
      <Start>${start}T08:00:00</Start><Finish>${finish}T17:00:00</Finish><Duration>PT${days * 8}H0M0S</Duration>${preds
        .map((p) => `<PredecessorLink><PredecessorUID>${p}</PredecessorUID><Type>1</Type></PredecessorLink>`)
        .join("")}
    </Task>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>${stamp} Inactive</Name>
  <StartDate>2027-03-01T08:00:00</StartDate>
  <MinutesPerDay>480</MinutesPerDay>
  <Tasks>${task(1, "Survey", "2027-03-01", "2027-03-05", 5, 1, [])}${task(2, "Rework", "2027-03-08", "2027-03-10", 3, 0, [1])}${task(
    3,
    "Pour",
    "2027-03-08",
    "2027-03-09",
    2,
    1,
    [1, 2]
  )}
  </Tasks>
</Project>`;
}

async function openTask(page: Page, projectId: string, title: string) {
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: title, exact: true }).first().getAttribute("href");
  await page.goto(href!);
  return page.getByRole("dialog", { name: title });
}

test("an inactive task from Project XML stays out of the schedule until it is turned back on", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `IN${Date.now().toString().slice(-6)}`;

  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.xml`,
    mimeType: "application/xml",
    buffer: Buffer.from(projectXml(stamp)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await expect(wizard).not.toContainText("Inactive tasks");
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // Struck through in the Gantt table.
  const title = page.getByRole("button", { name: `${stamp} Rework`, exact: true }).first();
  await expect(title).toHaveCSS("text-decoration-line", "line-through", { timeout: 30_000 });
  await page.screenshot({ path: "test-results/inactive-1-gantt.png" });

  let drawer = await openTask(page, projectId, `${stamp} Rework`);
  const active = drawer.getByTestId("task-active");
  await expect(active).not.toBeChecked({ timeout: 30_000 });
  await expect(drawer.getByTestId("task-inactive-note")).toBeVisible();

  // Pour follows Survey only while Rework is inactive.
  drawer = await openTask(page, projectId, `${stamp} Pour`);
  await expect(drawer.getByTestId("task-current-dates")).toContainText("8 Mar 2027", { timeout: 30_000 });

  drawer = await openTask(page, projectId, `${stamp} Rework`);
  // The box follows the saved task (like Milestone), so it shows ticked only
  // once the save is back: click, then wait, rather than check().
  await drawer.getByTestId("task-active").click();
  await expect(drawer.getByTestId("task-active")).toBeChecked({ timeout: 30_000 });
  await expect(drawer.getByTestId("task-inactive-note")).toBeHidden({ timeout: 30_000 });

  drawer = await openTask(page, projectId, `${stamp} Pour`);
  await expect(drawer.getByTestId("task-current-dates")).toContainText("11 Mar 2027", { timeout: 30_000 });
  await page.screenshot({ path: "test-results/inactive-2-active.png" });
});
