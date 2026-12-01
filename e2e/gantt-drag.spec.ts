/**
 * Gantt bar dragging: middle moves both dates, ends change one date.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/gantt-drag.spec.ts
 */
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

/** Fresh project per run (shared demo data drifts as runs move its bars). */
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
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dates(label: string) {
  const m = label.match(/(\d{2}) (\w{3}) (\d{4}) to (\d{2}) (\w{3}) (\d{4})/);
  if (!m) throw new Error(`no dates in "${label}"`);
  const d = (dd: string, mon: string, y: string) => Date.UTC(+y, MONTHS.indexOf(mon), +dd) / 86_400_000;
  return { start: d(m[1]!, m[2]!, m[3]!), end: d(m[4]!, m[5]!, m[6]!) };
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

async function confirm(page: Page, button: string) {
  const dialog = page.getByRole("dialog", { name: "Reason for date change" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Reason for date change").fill("e2e drag check");
  await dialog.getByRole("button", { name: button }).click();
  await expect(dialog).toBeHidden();
  // Tasks with dependents then offer to shift successors — expected; decline.
  const shift = page.getByRole("dialog", { name: "Shift successors?" });
  try {
    await shift.waitFor({ timeout: 2_500 });
    await shift.getByRole("button", { name: "Leave as is" }).first().click();
    await expect(shift).toBeHidden();
  } catch {
    /* no successors */
  }
}

test("drag the middle to move, the ends to change start or finish", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/login");
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  const project = await importSample(page);
  await page.goto(`/projects/${project}/schedule?zoom=day`);

  // Pick a short bar whose both ends are really clickable once scrolled in.
  const handles = page.locator('[data-testid^="gantt-handle-end-"]:visible');
  await expect(handles.first()).toBeAttached({ timeout: 20_000 });
  const hitsHandle = async (testId: string) => {
    const box = await page.locator(`[data-testid="${testId}"]:visible`).boundingBox();
    if (!box) return false;
    return page.evaluate(
      ([x, y, want]) => document.elementFromPoint(x as number, y as number)?.getAttribute("data-testid") === want,
      [box.x + box.width / 2, box.y + box.height / 2, testId]
    );
  };
  let id = "";
  for (let i = 0; i < Math.min(await handles.count(), 80) && !id; i++) {
    const h = handles.nth(i);
    const candidate = (await h.getAttribute("data-testid"))!.replace("gantt-handle-end-", "");
    const barEl = h.locator("xpath=..");
    const w = (await barEl.boundingBox())?.width ?? 0;
    if (w < 60 || w > 500) continue;
    await barEl.scrollIntoViewIfNeeded();
    if ((await hitsHandle(`gantt-handle-end-${candidate}`)) && (await hitsHandle(`gantt-handle-start-${candidate}`))) {
      id = candidate;
    }
  }
  expect(id, "a short editable bar with both ends on screen").not.toBe("");
  const bar = page.locator(`[data-testid="gantt-handle-end-${id}"]:visible`).locator("xpath=..");
  const before = dates((await bar.getAttribute("aria-label"))!);

  // Finish only.
  await dragBy(page, page.locator(`[data-testid="gantt-handle-end-${id}"]:visible`), 90);
  await confirm(page, "Change finish");
  await expect.poll(async () => dates((await bar.getAttribute("aria-label"))!).end).toBeGreaterThan(before.end);
  const afterEnd = dates((await bar.getAttribute("aria-label"))!);
  expect(afterEnd.start).toBe(before.start);

  // Start only.
  await dragBy(page, page.locator(`[data-testid="gantt-handle-start-${id}"]:visible`), -90);
  await confirm(page, "Change start");
  await expect.poll(async () => dates((await bar.getAttribute("aria-label"))!).start).toBeLessThan(before.start);
  const afterStart = dates((await bar.getAttribute("aria-label"))!);
  expect(afterStart.end).toBe(afterEnd.end);

  // Whole bar: both move by the same amount.
  await dragBy(page, bar, 90);
  await confirm(page, "Move task");
  await expect.poll(async () => dates((await bar.getAttribute("aria-label"))!).start).toBeGreaterThan(afterStart.start);
  const moved = dates((await bar.getAttribute("aria-label"))!);
  expect(moved.end - moved.start).toBe(afterStart.end - afterStart.start);

  // Saved, not just on screen.
  await page.reload();
  const reloaded = page.locator(`[data-testid="gantt-handle-end-${id}"]:visible`).locator("xpath=..");
  await expect.poll(async () => dates((await reloaded.getAttribute("aria-label"))!).start).toBe(moved.start);
});
