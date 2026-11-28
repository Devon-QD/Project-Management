import { expect, test } from "@playwright/test";

async function login(
  page: import("@playwright/test").Page,
  email: string,
  password = "Password123!"
) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible({
    timeout: 10_000,
  });
}

test.describe("Phase 1 Done when (local)", () => {
  test("PM sees seeded Chaguaramas project on portfolio", async ({ page }) => {
    await login(page, "pm@pm-tu.local");
    await expect(page.getByText(/Chaguaramas Jetty/i)).toBeVisible();
  });

  test("search API finds chag", async ({ page }) => {
    await login(page, "pm@pm-tu.local");
    const res = await page.request.get("/api/search?q=chag");
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(
      (body.hits as { label: string }[]).some((h) =>
        /chaguaramas/i.test(h.label)
      )
    ).toBe(true);
  });

  test("Viewer is blocked from email settings", async ({ page }) => {
    await login(page, "viewer@pm-tu.local");
    await page.goto("/settings/email");
    await expect(page).not.toHaveURL(/\/settings\/email/);
    await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  });

  test("Site Staff can open task board", async ({ page }) => {
    await login(page, "site@pm-tu.local");
    await page.goto("/projects");
    await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
    await page.getByRole("link", { name: /Chaguaramas Jetty/i }).click();
    await page
      .getByRole("navigation", { name: "Project" })
      .getByRole("link", { name: "Tasks", exact: true })
      .click();
    await expect(page.getByText(/Mobilisation|Strip-out/i).first()).toBeVisible();
  });

  test("project dashboard shows S-curve section", async ({ page }) => {
    await login(page, "pm@pm-tu.local");
    await page.goto("/projects");
    await page.getByRole("link", { name: /Chaguaramas Jetty/i }).click();
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByText(/S-curve/i)).toBeVisible();
  });
});
