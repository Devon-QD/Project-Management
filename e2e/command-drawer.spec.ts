/**
 * Command drawer (1.11.0): the task drawer as one place to talk and decide.
 * - comment, reply in the thread, pin the comment as a key decision;
 * - mark it At risk in Health (1.46.0: a back-on-track date and a note):
 *   header pill, the episode card, timeline entry, both filters;
 * - add a successor (type-to-search picker) with a type and lag; it
 *   overlaps, so the drawer offers to shift it;
 * - reload: thread, pin and pulse come back; the Gantt hover card says
 *   the task is at risk from a status pulse.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/command-drawer.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Next Monday at least a week out, so every date is in the future. */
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
 * Survey runs Monday to Friday and Frame follows it. Roof is free-standing
 * and starts mid-week, so making it follow Survey (FS) needs a shift.
 */
function programme(stamp: string) {
  const mon = mondayAhead();
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Frame,2,${iso(mon, 7)},${iso(mon, 11)},0,1`,
    `3,${stamp} Roof,3,${iso(mon, 2)},${iso(mon, 3)},0,`,
  ].join("\n");
}

test("comment, reply, pin, pulse and add a successor in the task drawer", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await login(page);
  const stamp = `CD${Date.now().toString().slice(-6)}`;

  // A fresh three-task project from a CSV import.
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

  // Open Survey's drawer through its ?task= link.
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: `${stamp} Survey` }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: `${stamp} Survey` });
  const commentForm = drawer.getByTestId("task-comment-form");
  await expect(commentForm).toBeVisible({ timeout: 30_000 });
  const activity = drawer.getByTestId("task-activity");

  // Comment.
  const decision = `${stamp} Deliveries use the north gate only`;
  await commentForm.getByRole("combobox", { name: "Comment" }).fill(decision);
  await commentForm.getByRole("button", { name: "Post", exact: true }).click();
  const thread = activity.locator('li[data-kind="comment"]', { hasText: decision });
  await expect(thread).toBeVisible({ timeout: 20_000 });

  // Reply in the same thread.
  const reply = `${stamp} Agreed, gate two stays locked`;
  await thread.getByRole("button", { name: "Reply" }).first().click();
  const replyForm = thread.getByTestId("task-reply-form");
  await replyForm.getByRole("combobox", { name: "Reply" }).fill(reply);
  await replyForm.getByRole("button", { name: "Post reply" }).click();
  await expect(replyForm).toBeHidden({ timeout: 20_000 });
  await expect(thread.getByTestId("task-replies")).toContainText(reply);
  // One thread, not two top-level comments.
  await expect(activity.locator('li[data-kind="comment"]')).toHaveCount(1);

  // Pin the comment as a key decision: the strip at the top shows it.
  await thread.getByRole("button", { name: "Pin as key decision" }).first().click();
  const decisions = drawer.getByTestId("key-decisions");
  await expect(decisions).toBeVisible({ timeout: 20_000 });
  await expect(decisions).toContainText(decision);
  await expect(thread.getByRole("button", { name: "Unpin key decision" })).toBeVisible();

  // Health: At risk with a back-on-track date and a note.
  const health = drawer.getByTestId("task-health");
  await health.getByRole("radiogroup", { name: "Health" }).getByRole("radio", { name: "At risk" }).click();
  await expect(health.getByRole("radio", { name: "At risk" })).toHaveAttribute("aria-checked", "true");
  const healthForm = health.getByTestId("task-health-form");
  await expect(healthForm).toHaveAttribute("data-mode", "open");
  await healthForm.getByLabel("Back on track by").fill(iso(mondayAhead(), 14));
  const summary = `${stamp} Survey crew short two people this week`;
  await healthForm.getByRole("textbox", { name: "Health note" }).fill(summary);
  await expect(healthForm).toContainText(`${1000 - summary.length} characters left`);
  await healthForm.getByRole("button", { name: "Save" }).click();
  await expect(healthForm).toBeHidden({ timeout: 20_000 });
  const episode = health.getByTestId("task-episode");
  await expect(episode).toHaveAttribute("data-level", "at_risk");
  await expect(episode.getByTestId("task-episode-entry").first()).toContainText(summary);
  const pill = drawer.getByTestId("task-pulse-pill").first();
  await expect(pill).toHaveAttribute("data-pulse", "at_risk", { timeout: 20_000 });
  await expect(pill).toContainText("At risk");
  const pulseRow = activity.locator('li[data-kind="pulse"]', { hasText: summary });
  await expect(pulseRow).toBeVisible();
  await page.screenshot({ path: "test-results/command-drawer-1-activity.png" });

  // Filters: Comments hides changes, Changes hides comments; pulses show in both.
  const filters = drawer.getByRole("group", { name: "Show activity" });
  await filters.getByRole("button", { name: /^Comments/ }).click();
  await expect(thread).toBeVisible();
  await expect(pulseRow).toBeVisible();
  await expect(activity.locator('li[data-kind="status"]')).toHaveCount(0);
  await filters.getByRole("button", { name: /^Changes/ }).click();
  await expect(thread).toBeHidden();
  await expect(pulseRow).toBeVisible();
  await filters.getByRole("button", { name: /^All/ }).click();
  await expect(thread).toBeVisible();

  // Successors: Frame already follows Survey; add Roof FS + 1d.
  const successors = drawer.getByTestId("task-successors");
  await successors.scrollIntoViewIfNeeded();
  await expect(successors).toContainText(`${stamp} Frame`);
  const add = successors.getByRole("combobox", { name: "Add successor" });
  await add.fill(`${stamp} Roof`);
  await successors.getByRole("option", { name: new RegExp(`${stamp} Roof`) }).click();
  await expect(add).toHaveValue(new RegExp(`${stamp} Roof`));
  await successors.getByLabel("New successor link type").selectOption("FS");
  await successors.getByLabel("New successor lag days").fill("1");
  await successors.getByRole("button", { name: "Add", exact: true }).click();
  const shift = drawer.getByRole("region", { name: "Shift successors" });
  await expect(shift).toBeVisible({ timeout: 20_000 });
  await expect(shift).toContainText(`${stamp} Roof`);
  await expect(successors.getByLabel(`Successor link type for ${stamp} Roof`)).toHaveValue("FS");
  await expect(successors.getByLabel(`Successor lag days for ${stamp} Roof`)).toHaveValue("1");
  await page.screenshot({ path: "test-results/command-drawer-2-successors.png" });
  await shift.getByRole("button", { name: "Leave as is" }).click();
  await expect(shift).toBeHidden();

  // Reload: the thread, the pin and the episode are stored.
  await page.reload();
  const again = page.getByRole("dialog", { name: `${stamp} Survey` });
  await expect(again.getByTestId("key-decisions")).toContainText(decision, { timeout: 30_000 });
  await expect(again.getByTestId("task-pulse-pill").first()).toHaveAttribute("data-pulse", "at_risk");
  await expect(again.getByTestId("task-episode")).toContainText(summary);
  await expect(again.getByTestId("task-replies")).toContainText(reply);
  await expect(again.getByTestId("task-successors")).toContainText(`${stamp} Roof`);

  // The Gantt hover card says why the task is flagged: the pulse, not a delivery.
  await page.goto(`/projects/${projectId}/schedule`);
  const surveyBar = page.getByRole("button", { name: new RegExp(`^${stamp} Survey: `) });
  await expect(surveyBar).toBeVisible({ timeout: 30_000 });
  // The Gantt scrolls to the plan after loading and drops hovers on scroll:
  // hover again until the card stays.
  await expect(async () => {
    await surveyBar.hover({ position: { x: 4, y: 6 } });
    await surveyBar.hover();
    await expect(page.getByTestId("gantt-hover-at-risk")).toContainText("At risk · status pulse", {
      timeout: 1_000,
    });
  }).toPass({ timeout: 20_000 });
});
