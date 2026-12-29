/**
 * Status date and Update Project (1.35), as Microsoft Project's
 * Project › Update Project: preview, apply as one change, the status date
 * line, the progress line, one Undo for the lot, then rescheduling
 * unfinished work after the status date.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/update-project.spec.ts
 */
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { pressDisplay, pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** Fresh project per run (tt-programme.csv: March–May 2026, with a baseline). */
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

async function openDialog(page: Page) {
  const dialog = page.getByTestId("update-project-dialog");
  // The first click can land before hydration: click until it opens.
  await expect(async () => {
    if (!(await dialog.isVisible())) await pressTool(page, "gantt-update-project");
    await expect(dialog).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

test("status date, Update Project, progress line and one undo", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1700, height: 1000 });
  await login(page);
  const project = await importSample(page);
  await page.goto(`/projects/${project}/schedule?zoom=week`);
  await expect(page.getByTestId("gantt-status-date-line")).toHaveCount(0);

  // 1. Complete through Fri 20 Mar 2026: Excavate (60%) and Pour blinding are
  //    due to finish; Fix reinforcement (19–25 Mar) has 2 of its 5 days due.
  let dialog = await openDialog(page);
  await page.getByTestId("update-project-date").fill("2026-03-20");
  await page.getByTestId("update-project-preview").click();
  await expect(page.getByTestId("update-project-summary")).toHaveText("3 tasks updated.", { timeout: 20_000 });
  const list = page.getByTestId("update-project-preview-list");
  await expect(list.locator("li").filter({ hasText: "Excavate foundations" })).toContainText("Complete (100%)");
  await expect(list.locator("li").filter({ hasText: "Pour blinding" })).toContainText("Complete (100%)");
  await expect(list.locator("li").filter({ hasText: "Fix reinforcement" })).toContainText("0% → 40% complete");
  // The project finish before and after (1.51.0).
  await expect(page.getByTestId("update-project-finish")).toHaveText(/^Project finish (stays|moves from) /);
  await page.getByTestId("update-project-apply").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "Update Project as at 20 Mar 2026" })).toContainText(
    "Saved 3 changes"
  );

  // 2. The status date line and its label.
  await expect(page.getByTestId("gantt-status-date-line")).toBeVisible();
  await expect(page.getByTestId("gantt-status-date-label")).toHaveAttribute("title", "Status date 2026-03-20");

  // 3. Show › Progress line.
  await pressDisplay(page, "gantt-show-menu");
  await page.getByTestId("gantt-progress-line-toggle").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("gantt-progress-line")).toBeVisible();
  await expect(page.getByTestId("gantt-progress-line").locator("polyline")).toHaveAttribute("points", /\d/);

  // 4. One Undo takes the whole update back: the same preview comes again.
  const undo = page.getByRole("button", { name: "Undo · Update Project as at 20 Mar 2026" });
  await expect(undo).toBeEnabled({ timeout: 20_000 });
  await undo.click();
  await expect(page.getByRole("button", { name: "Redo · Update Project as at 20 Mar 2026" })).toBeEnabled({
    timeout: 20_000,
  });
  dialog = await openDialog(page);
  await expect(page.getByTestId("update-project-date")).toHaveValue("2026-03-20");
  await page.getByTestId("update-project-preview").click();
  await expect(page.getByTestId("update-project-summary")).toHaveText("3 tasks updated.", { timeout: 20_000 });

  // 5. Reschedule unfinished work after the status date: Excavate (60% of 8
  //    days) splits and resumes Mon 23 Mar; the tasks not started move there.
  await page.getByTestId("update-project-mode-reschedule").check();
  await page.getByTestId("update-project-preview").click();
  await expect(list.locator("li").filter({ hasText: "Excavate foundations" })).toContainText("Work left resumes 23 Mar 2026", {
    timeout: 20_000,
  });
  await expect(list.locator("li").filter({ hasText: "Pour blinding" })).toContainText("Moves to 23 Mar 2026");
  await page.getByTestId("update-project-apply").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "Update Project as at 20 Mar 2026" })).toContainText("Saved");

  // 6. The status date stays after a reload.
  await page.reload();
  await expect(page.getByTestId("gantt-status-date-line")).toBeVisible({ timeout: 30_000 });
});
