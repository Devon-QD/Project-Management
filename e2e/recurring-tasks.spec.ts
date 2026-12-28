/**
 * Recurring tasks (release E): make a weekly site meeting from the schedule,
 * start one occurrence, change the pattern, and check the started one is
 * kept as it was while the untouched ones move. Then open its meeting notes.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/recurring-tasks.spec.ts
 */
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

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
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  return new URL(page.url()).pathname.split("/")[2]!;
}

/** Leave exactly these weekdays (0 = Sunday) pressed. */
async function pickWeekdays(scope: Locator, days: number[]) {
  for (let d = 0; d < 7; d++) {
    const button = scope.getByTestId(`recurrence-day-${d}`);
    const on = (await button.getAttribute("aria-pressed")) === "true";
    if (on !== days.includes(d)) await button.click();
  }
}

/** A server action finishing (Next sends them as POSTs with a Next-Action header). */
function actionDone(page: Page) {
  return page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), {
    timeout: 30_000,
  });
}

test("a weekly series keeps its started occurrence when the pattern changes", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const projectId = await importSample(page);
  const title = `Site meeting ${Date.now().toString().slice(-5)}`;

  // New recurring task from the schedule toolbar. The first click can land
  // before the page is interactive, so retry it.
  const dialog = page.getByTestId("new-recurring-dialog");
  await expect(async () => {
    await pressTool(page, "gantt-new-recurring");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(dialog.getByTestId("recurrence-form")).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel("Recurring task name").fill(title);
  await dialog.getByTestId("recurrence-frequency-weekly").click();
  await pickWeekdays(dialog, [1]);
  await dialog.getByLabel("Occurrences").fill("6");
  await expect(dialog.getByTestId("recurrence-preview-summary")).toHaveText("Makes 6 occurrences", {
    timeout: 20_000,
  });
  await expect(dialog.getByTestId("recurrence-preview")).toHaveAttribute("data-pending", "false");
  await page.screenshot({ path: "test-results/recurring-1-new.png" });
  await dialog.getByTestId("recurrence-save").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // The drawer opens on the series: six Mondays.
  const section = page.getByTestId("task-recurrence");
  await expect(section.getByTestId("recurrence-pattern")).toHaveText(/^Every week on Mon, 6 times/, {
    timeout: 20_000,
  });
  const list = section.getByTestId("recurrence-occurrences").locator("li");
  await expect(list).toHaveCount(6);
  const summaryId = (await section.getAttribute("data-task-id"))!;
  const second = section.getByTestId("recurrence-occurrence-2");
  await expect(second).toContainText("Mon ");
  const secondDate = (await second.innerText()).replace(/\s·.*$/, "").trim();

  // Start occurrence 2.
  await second.getByRole("button").click();
  const occurrence = page.getByTestId("task-recurrence");
  await expect(occurrence).toContainText(`Occurrence 2 of ${title}`, { timeout: 20_000 });
  const saved = actionDone(page);
  await page.getByRole("dialog").getByLabel("Task status").selectOption("in_progress");
  await saved;
  await expect(page.getByRole("dialog").getByLabel("Task status")).toHaveValue("in_progress");

  // A meeting: its notes open in the notes pane (made on first use), and the
  // drawer gets out of the way.
  await page.getByTestId("recurrence-meeting-notes").click();
  const dock = page.getByTestId("notes-dock");
  await expect(dock.getByTestId("note-title")).toHaveValue(`${title} 2`, { timeout: 20_000 });
  await expect(page.getByTestId("task-recurrence")).toHaveCount(0);
  await expect(dock).toBeInViewport();
  await page.screenshot({ path: "test-results/recurring-2-notes.png" });

  // Back to the series from its Gantt row (the mark says it repeats); change Monday to Thursday.
  const row = page.locator(`button[title="${title}"]`);
  await row.scrollIntoViewIfNeeded();
  await expect(row.locator("xpath=..").getByTestId("recurring-mark")).toBeVisible();
  await row.click();
  await expect(section.getByTestId("recurrence-pattern")).toBeVisible({ timeout: 20_000 });
  await section.getByTestId("recurrence-edit").click();
  const editor = section.getByTestId("recurrence-editor");
  await pickWeekdays(editor, [4]);
  const summary = editor.getByTestId("recurrence-preview-summary");
  await expect(summary).toHaveText(/^Adds 6, removes 5, keeps 1 \(started\)/, { timeout: 20_000 });
  await expect(editor.getByTestId("recurrence-keeps")).toContainText("started");
  await page.screenshot({ path: "test-results/recurring-3-preview.png" });
  const applied = actionDone(page);
  await editor.getByTestId("recurrence-save").click();
  await applied;
  await expect(editor).toBeHidden({ timeout: 20_000 });

  // The started one is where it was; the rest are Thursdays now.
  const check = async () => {
    const s = page.getByTestId("task-recurrence");
    await expect(s.getByTestId("recurrence-pattern")).toHaveText(/^Every week on Thu/, { timeout: 20_000 });
    const items = s.getByTestId("recurrence-occurrences").locator("li");
    await expect(items).toHaveCount(7);
    const kept = s.getByTestId("recurrence-occurrence-2");
    await expect(kept).toHaveAttribute("data-state", "started");
    await expect(kept).toContainText(secondDate);
    const texts = await items.allInnerTexts();
    expect(texts.filter((t) => t.includes("Mon "))).toHaveLength(1);
    expect(texts.filter((t) => t.includes("Thu "))).toHaveLength(6);
  };
  await check();
  await page.screenshot({ path: "test-results/recurring-4-applied.png" });

  // Saved: the Tasks list marks the series and opens it from the URL.
  await page.goto(`/projects/${projectId}/tasks?task=${summaryId}`);
  await check();
  await expect(page.getByTestId("recurring-mark").first()).toBeVisible();
  await expect(page.getByTestId("recurring-occurrence-mark").first()).toBeVisible();
});
