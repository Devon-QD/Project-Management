import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

async function loginAsPm(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
}

test.describe("Phase 0/1 smoke", () => {
  test("login page is branded", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByTestId("login-brand")).toBeVisible();
    await expect(page.getByTestId("login-version")).toHaveText(/^v\d+\.\d+\.\d+/);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });

  test("home shows branded shell after login", async ({ page }) => {
    await loginAsPm(page);
    await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  });

  test("health endpoint is ok", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.app).toBe("EdgeProjects");
  });

  test("404 is branded", async ({ page }) => {
    await loginAsPm(page);
    await page.goto("/this-route-does-not-exist");
    await expect(page.getByText("404")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
  });

  test("home has no serious a11y violations", async ({ page }) => {
    await loginAsPm(page);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(serious).toEqual([]);
  });
});
