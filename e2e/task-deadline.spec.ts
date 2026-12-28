/**
 * Task deadlines (1.15): set one in the drawer, see the marker on the Gantt,
 * and watch it turn red when the bar is dragged past it.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/task-deadline.spec.ts
 */
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressFilter } from "./schedule-menus";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "… 02 Mar 2026 to 13 Mar 2026" → the finish as YYYY-MM-DD. */
function finishIso(label: string) {
  const m = label.match(/to (\d{2}) (\w{3}) (\d{4})/);
  if (!m) throw new Error(`no finish in "${label}"`);
  return `${m[3]}-${String(MONTHS.indexOf(m[2]!) + 1).padStart(2, "0")}-${m[1]}`;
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
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 30_000 });
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function dragBy(page: Page, target: Locator, dx: number) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

/** The drawer covers the right of the chart; Escape only works with focus inside it. */
async function closeDrawer(page: Page) {
  const drawer = page.getByRole("dialog").filter({ has: page.getByTestId("task-deadline-status") });
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
}

async function hitsHandle(page: Page, testId: string) {
  const box = await page.locator(`[data-testid="${testId}"]:visible`).boundingBox();
  if (!box) return false;
  return page.evaluate(
    ([x, y, want]) => document.elementFromPoint(x as number, y as number)?.getAttribute("data-testid") === want,
    [box.x + box.width / 2, box.y + box.height / 2, testId]
  );
}

test("a deadline set in the drawer marks the Gantt and turns red when the bar passes it", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  const project = await importSample(page);
  await page.goto(`/projects/${project}/schedule?zoom=day`);

  // A short leaf bar of an unfinished task.
  const handles = page.locator('[data-testid^="gantt-handle-end-"]:visible');
  await expect(handles.first()).toBeAttached({ timeout: 20_000 });
  let id = "";
  for (let i = 0; i < Math.min(await handles.count(), 80) && !id; i++) {
    const h = handles.nth(i);
    const bar = h.locator("xpath=..");
    const w = (await bar.boundingBox())?.width ?? 0;
    if (w < 60 || w > 500) continue;
    if (/100% complete|not applicable/.test((await bar.getAttribute("aria-label")) ?? "")) continue;
    const candidate = (await h.getAttribute("data-testid"))!.replace("gantt-handle-end-", "");
    await bar.scrollIntoViewIfNeeded();
    // Room to drag the finish 3 days right without leaving the screen.
    const hb = await h.boundingBox();
    if (!hb || hb.x + 130 > 1600) continue;
    if (!(await hitsHandle(page, `gantt-handle-end-${candidate}`))) continue;
    id = candidate;
  }
  expect(id, "a short editable bar of an unfinished task").not.toBe("");
  const bar = page.locator(`[data-testid="gantt-handle-end-${id}"]:visible`).locator("xpath=..");
  await bar.scrollIntoViewIfNeeded();
  const finish = finishIso((await bar.getAttribute("aria-label"))!);
  await expect(page.getByTestId(`gantt-deadline-${id}`)).toHaveCount(0);

  // Set the deadline to the bar's finish in the drawer.
  await bar.click();
  const status = page.getByTestId("task-deadline-status");
  await expect(status).toHaveText("No deadline");
  const input = page.getByRole("dialog").getByLabel("Deadline", { exact: true });
  await input.fill(finish);
  // Tab inside a date input moves between its day/month/year parts; leave the field.
  await input.blur();
  await expect(status).toHaveText("Finishes on its deadline");
  await page.screenshot({ path: "test-results/deadline-1-drawer.png" });
  await closeDrawer(page);

  // The marker: on time, so green.
  const marker = page.getByTestId(`gantt-deadline-${id}`);
  await expect(marker).toBeVisible();
  await expect(marker).toHaveAttribute("data-missed", "false");
  await expect(marker).toHaveAttribute("aria-label", /^Deadline /);
  await marker.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/deadline-2-on-time.png" });

  // Drag the finish three days later: red.
  expect(await hitsHandle(page, `gantt-handle-end-${id}`), "the end handle is on screen").toBe(true);
  await dragBy(page, page.locator(`[data-testid="gantt-handle-end-${id}"]:visible`), 3 * 34 + 6);
  const dialog = page.getByRole("dialog", { name: "Reason for date change" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Reason for date change").fill("e2e deadline check");
  await dialog.getByRole("button", { name: "Change finish" }).click();
  await expect(dialog).toBeHidden();
  const shift = page.getByRole("dialog", { name: "Shift successors?" });
  try {
    await shift.waitFor({ timeout: 2_500 });
    await shift.getByRole("button", { name: "Leave as is" }).first().click();
  } catch {
    /* no successors */
  }
  await expect(marker).toHaveAttribute("data-missed", "true");
  await page.screenshot({ path: "test-results/deadline-3-missed.png" });

  // The Missed deadline filter finds it, and the drawer says so in words.
  await pressFilter(page, '[data-gantt-chip="missed_deadline"]');
  await expect(page.getByTestId(`gantt-row-${id}`)).toBeVisible();
  await bar.click();
  await expect(status).toHaveText(/^Finishes \d+ working days? after its deadline$/);
  await expect(status).toHaveAttribute("data-state", "late");

  // Saved, not just on screen.
  await closeDrawer(page);
  await page.reload();
  await expect(page.getByTestId(`gantt-deadline-${id}`)).toHaveAttribute("data-missed", "true", {
    timeout: 20_000,
  });
});
