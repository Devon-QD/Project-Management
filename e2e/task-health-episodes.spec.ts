/**
 * At risk / Blocked timeline (1.46.0), in the task panel and the report:
 * - Blocked in the Status list opens the Health form (no separate pulse
 *   section): the status changes only once a note and a back-on-track date
 *   are saved;
 * - notes and a moved date (with its reason) build the episode's history;
 * - In progress in the Status list ends it through the same form ("Back on
 *   track"), and the episode moves to "Earlier";
 * - the project report lists it under Assessment and notes with its notes;
 * - checklist ticks show at once and all of them are saved (one after another).
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/task-health-episodes.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** YYYY-MM-DD in Trinidad and Tobago, `addDays` from today. */
function astDay(addDays = 0) {
  const d = new Date(Date.now() - 4 * 3600_000);
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}

function programme(stamp: string) {
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Steel,1,${astDay(-3)},${astDay(10)},0,`,
    `2,${stamp} Roof,2,${astDay(11)},${astDay(20)},0,1`,
  ].join("\n");
}

test("Blocked from Status opens Health; notes, a moved date and back on track show in the report", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await login(page);
  const stamp = `HE${Date.now().toString().slice(-6)}`;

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

  // The panel opens straight from the list row.
  await page.goto(`/projects/${projectId}/tasks`);
  await page.getByRole("link", { name: `${stamp} Steel` }).first().click();
  const drawer = page.getByRole("dialog", { name: `${stamp} Steel` });
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  const status = drawer.getByLabel("Task status");
  const health = drawer.getByTestId("task-health");
  await expect(health).toBeVisible({ timeout: 30_000 });
  // One Health control: the old "Status pulse" block is gone.
  await expect(drawer.getByText("Status pulse", { exact: true })).toHaveCount(0);
  // 1.46.1 layout: state first, then the work, people, dates, links and
  // details; Request input sits with Activity, not in the header.
  const order = await drawer
    .locator("section[id^='task-']")
    .evaluateAll((els) => els.map((e) => e.id));
  const at = (id: string) => {
    expect(order, id).toContain(id);
    return order.indexOf(id);
  };
  expect(at("task-status")).toBeLessThan(at("task-overdue-flag"));
  expect(at("task-overdue-flag")).toBeLessThan(at("task-description"));
  expect(at("task-description")).toBeLessThan(at("task-activity"));
  expect(at("task-activity")).toBeLessThan(at("task-people"));
  expect(at("task-people")).toBeLessThan(at("task-schedule"));
  expect(at("task-schedule")).toBeLessThan(at("task-predecessors"));
  expect(at("task-successors")).toBeLessThan(at("task-details"));
  await expect(drawer.locator("#task-activity").getByTestId("request-input-open")).toBeVisible();
  await expect(drawer.locator('[data-slot="drawer-actions"]').getByTestId("request-input-open")).toHaveCount(0);

  // ---- Blocked from the Status list: the form asks first.
  await status.selectOption("blocked");
  const form = health.getByTestId("task-health-form");
  await expect(form).toHaveAttribute("data-mode", "open");
  await expect(health.getByRole("radio", { name: "Blocked" })).toHaveAttribute("aria-checked", "true");
  await expect(status).not.toHaveValue("blocked");
  // A date and a note are required: the browser stops Save without the
  // date (the date box is required), the form itself without the note.
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeVisible();
  expect(
    await form.getByLabel("Back on track by").evaluate((el) => (el as HTMLInputElement).validity.valueMissing)
  ).toBe(true);
  await form.getByLabel("Since").fill(astDay(-2));
  await form.getByLabel("Back on track by").fill(astDay(5));
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText("Write a short note.");
  await expect(status).not.toHaveValue("blocked");
  const opening = `${stamp} Crane down, waiting on the hire firm`;
  await form.getByRole("textbox", { name: "Health note" }).fill(opening);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  await expect(status).toHaveValue("blocked");
  const episode = health.getByTestId("task-episode");
  await expect(episode).toHaveAttribute("data-level", "blocked");
  await expect(episode).toContainText("Blocked since");
  await expect(episode.getByTestId("task-episode-entry")).toHaveCount(1);
  await expect(episode.getByTestId("task-episode-entry").first()).toContainText(opening);
  await expect(drawer.getByTestId("task-pulse-pill").first()).toHaveAttribute("data-pulse", "blocked");

  // ---- A note, then a moved date (the note is the reason).
  const note = `${stamp} Hire firm says Thursday`;
  await episode.getByRole("button", { name: "Add note" }).click();
  await health.getByTestId("task-health-form").getByRole("textbox", { name: "Health note" }).fill(note);
  await health.getByTestId("task-health-form").getByRole("button", { name: "Save" }).click();
  await expect(episode.getByTestId("task-episode-entry")).toHaveCount(2, { timeout: 20_000 });

  const reason = `${stamp} Replacement crane only free next week`;
  await episode.getByRole("button", { name: "Move date" }).click();
  const move = health.getByTestId("task-health-form");
  await expect(move).toHaveAttribute("data-mode", "target");
  await move.getByLabel("Back on track by").fill(astDay(9));
  await move.getByRole("textbox", { name: "Health note" }).fill(reason);
  await move.getByRole("button", { name: "Save" }).click();
  await expect(episode.getByTestId("task-episode-due")).toContainText("moved 1×", { timeout: 20_000 });
  await expect(episode.getByTestId("task-episode-entry")).toHaveCount(3);
  await page.screenshot({ path: "test-results/task-health-1-episode.png" });

  // ---- In progress from the Status list ends it through "Back on track".
  await status.selectOption("in_progress");
  const close = health.getByTestId("task-health-form");
  await expect(close).toHaveAttribute("data-mode", "close");
  await expect(close).toContainText("Status goes back to In progress");
  const fixed = `${stamp} Crane arrived, steel lifting again`;
  await close.getByRole("textbox", { name: "Health note" }).fill(fixed);
  await close.getByRole("button", { name: "Save" }).click();
  await expect(close).toBeHidden({ timeout: 20_000 });
  await expect(status).toHaveValue("in_progress");
  await expect(health.getByTestId("task-episode")).toHaveCount(0);
  await expect(health.getByRole("radio", { name: "On track" })).toHaveAttribute("aria-checked", "true");
  await expect(health.getByText("Earlier at risk or blocked (1)")).toBeVisible();

  // ---- Checklist: two items, both ticked quickly, both saved.
  const addItem = drawer.getByRole("textbox", { name: "New checklist item" });
  await addItem.scrollIntoViewIfNeeded();
  await addItem.fill(`${stamp} Lift plan signed`);
  await addItem.press("Enter");
  await addItem.fill(`${stamp} Banksman booked`);
  await addItem.press("Enter");
  const first = drawer.getByRole("checkbox", { name: `${stamp} Lift plan signed` });
  const second = drawer.getByRole("checkbox", { name: `${stamp} Banksman booked` });
  await expect(second).toBeVisible();
  await first.check();
  await second.check();
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  // Saves go one after another; the panel says when the last has landed.
  await expect(drawer).not.toHaveAttribute("data-saving", "true", { timeout: 20_000 });
  await page.reload();
  const again = page.getByRole("dialog", { name: `${stamp} Steel` });
  await expect(again.getByRole("checkbox", { name: `${stamp} Lift plan signed` })).toBeChecked({ timeout: 30_000 });
  await expect(again.getByRole("checkbox", { name: `${stamp} Banksman booked` })).toBeChecked();
  await expect(again.getByTestId("task-health").getByText("Earlier at risk or blocked (1)")).toBeVisible();

  // ---- The report: Assessment and notes lists the episode with its notes.
  await page.goto(`/projects/${projectId}/reports`);
  await page.getByRole("button", { name: "Generate report" }).click();
  // The full lists are in the appendix, closed on screen until asked for.
  await page.getByText("Appendix: full lists").filter({ visible: true }).click({ timeout: 90_000 });
  // The report page draws it twice: for print (hidden on screen) and on screen.
  const table = page.getByTestId("report-episodes").filter({ visible: true }).first();
  await expect(table).toBeVisible({ timeout: 90_000 });
  await expect(table).toContainText("At risk and blocked this period");
  await expect(table).toContainText(`${stamp} Steel`);
  await expect(table).toContainText(opening);
  await expect(table).toContainText(reason);
  await expect(table).toContainText(fixed);
  await page.screenshot({ path: "test-results/task-health-2-report.png", fullPage: true });
});
