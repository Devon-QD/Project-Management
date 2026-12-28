import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Open a page of the big project (E2E_BIG_PROJECT_ID) and wait for `ready`.
 * False when this database has no such project. The page's status does not
 * tell: a page that has started to stream answers 200 and then shows
 * "Page not found".
 */
export async function openBigProject(page: Page, path: string, ready: Locator, timeout = 120_000) {
  await page.goto(path);
  const missing = page.getByTestId("not-found");
  await expect(missing.or(ready).first()).toBeVisible({ timeout });
  return !(await missing.isVisible());
}
