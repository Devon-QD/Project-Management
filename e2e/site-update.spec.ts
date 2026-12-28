import path from "node:path";

import { expect, test } from "@playwright/test";

/**
 * Site update (1.56.0): on a phone, one screen sends a task's progress, what
 * is holding it up, a photo and a note.
 */
test("send a site update from a phone", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const res = await page.request.post("/api/auth/login", {
    multipart: {
      email: process.env.E2E_EMAIL ?? "d3serv@outlook.com",
      password: process.env.E2E_PASSWORD ?? "Password1",
    },
  });
  expect(res.ok()).toBe(true);

  await page.goto("/projects");
  const project = await page
    .locator('[data-testid="projects-list-row"] a')
    .filter({ hasNotText: /blank/i })
    .first()
    .getAttribute("href");
  await page.goto(`${project}/tasks`);
  // A dev server can still be hydrating the list: tap again until it opens.
  const open = page.getByTestId("site-update-open");
  await expect(async () => {
    if (!(await open.isVisible())) {
      await page.locator('a[href*="task="]').filter({ hasNotText: "100%" }).first().click({ timeout: 3_000 });
    }
    await expect(open).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 40_000 });
  await open.click();
  await expect(page).toHaveURL(/\/update\//, { timeout: 30_000 });

  const send = page.getByTestId("site-update-send");
  await expect(send).toBeDisabled();
  const step = page.getByRole("region", { name: "Progress" }).getByRole("button").nth(1);
  const value = (await step.textContent())!.trim();
  const note = `Rain stopped work ${Date.now()}`;
  await expect(async () => {
    await step.click();
    await expect(step).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Weather" }).click();
  await page.getByLabel("Choose photos").setInputFiles(path.join(__dirname, "../public/icon-192.png"));
  await expect(page.getByRole("button", { name: "Remove this photo" })).toBeVisible();
  await page.getByLabel("Note").fill(note);
  await send.click();

  await expect(page.getByTestId("site-update-done")).toContainText(value, { timeout: 30_000 });
  await page.getByRole("button", { name: "Back to the task" }).click();
  await expect(page.getByText(`Held up by weather. ${note} Added 1 photo.`)).toBeVisible({ timeout: 30_000 });
});
