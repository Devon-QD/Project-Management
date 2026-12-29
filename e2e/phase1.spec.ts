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
  // Home opens after sign-in (1.56.0).
  await expect(page.getByRole("heading", { name: "Waiting on you", exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

test.describe("Phase 1 Done when (local)", () => {
  test("PM sees seeded Chaguaramas project on portfolio", async ({ page }) => {
    await login(page, "pm@pm-tu.local");
    await page.goto("/projects");
    await expect(page.getByRole("link", { name: "Chaguaramas Jetty Upgrade", exact: true }).first()).toBeVisible();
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
  });

  test("Site Staff can open task board", async ({ page }) => {
    await login(page, "site@pm-tu.local");
    await page.goto("/projects");
    await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Chaguaramas Jetty Upgrade", exact: true }).first().click();
    await page
      .getByRole("navigation", { name: "Project" })
      .getByRole("link", { name: "Plan", exact: true })
      .click();
    await expect(page.getByText(/Mobilisation|Strip-out/i).first()).toBeVisible();
  });

  // 1.57.3: the page's own redirect came after the response had started, and
  // "Application error" filled the window for a second first.
  test("Site Staff opening a page they may not see lands elsewhere at once", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await login(page, "site@pm-tu.local");
    await page.goto("/projects");
    const project = await page
      .getByRole("link", { name: "Chaguaramas Jetty Upgrade", exact: true })
      .first()
      .getAttribute("href");
    for (const [from, to] of [
      ["/portfolio", "/projects"],
      ["/projects/new", "/"],
      [`${project}/cost`, "/"],
      ["/settings/updates", "/settings"],
    ] as const) {
      const response = await page.goto(from);
      // The server answered with a redirect; nothing was left to the browser.
      expect(response?.request().redirectedFrom()?.url()).toContain(from);
      expect(new URL(page.url()).pathname).toBe(to);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test("project dashboard shows progress against plan", async ({ page }) => {
    await login(page, "pm@pm-tu.local");
    await page.goto("/projects");
    await page.getByRole("link", { name: "Chaguaramas Jetty Upgrade", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: /Progress against plan/ })).toBeVisible();
  });
});
