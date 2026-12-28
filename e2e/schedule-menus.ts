import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Since 1.56.0 the schedule has one toolbar row: rare commands are in Tools,
 * view options in Display, filters in Filter. These open the right one first.
 * (A dev server can still be hydrating: press again until it opens.)
 */
async function open(page: Page, trigger: string, inside: Locator) {
  await expect(async () => {
    if (!(await inside.isVisible())) await page.getByTestId(trigger).click();
    await expect(inside).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}

/** Press a command in the Tools menu (a test id, or a CSS selector). */
export async function pressTool(page: Page, target: string) {
  const item = target.startsWith("[") ? page.getByTestId("gantt-tools-menu").locator(target) : page.getByTestId(target);
  await open(page, "gantt-tools", item);
  await item.click();
}

/** Press a control in the Display panel. */
export async function pressDisplay(page: Page, testId: string) {
  const item = page.getByTestId(testId);
  await open(page, "gantt-display", item);
  await item.click();
}

/** Press a control in the Filter panel (a test id, or a CSS selector). */
export async function pressFilter(page: Page, target: string) {
  const item = target.startsWith("[")
    ? page.getByTestId("gantt-filters").locator(target)
    : page.getByTestId(target);
  await open(page, "gantt-filter-menu", item);
  await item.click();
}
