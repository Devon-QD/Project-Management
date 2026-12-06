/**
 * Microsoft / Google sign-in (1.43), on an install without it set up:
 * - the sign-in page has no provider buttons and the password form works;
 * - Settings → Security says it is off.
 * The flow itself is covered against a fake provider in
 * src/lib/auth/oidc-login.test.ts.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/sso-status.spec.ts
 */
import { expect, test } from "@playwright/test";

test("no provider buttons until one is set up, and Security says so", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByTestId("sso-buttons")).toHaveCount(0);
  const start = await page.request.get("/api/auth/oidc/microsoft/start", { maxRedirects: 0 });
  expect(start.status()).toBe(303);
  expect(new URL(start.headers().location!, "http://x").searchParams.get("error")).toBe("That sign-in option is not set up here.");

  await page.getByLabel("Email").fill(process.env.E2E_ADMIN_EMAIL ?? "admin@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await page.goto("/settings/security");
  const card = page.getByTestId("sso-status-card");
  await expect(card).toContainText("Sign in with Microsoft or Google");
  await expect(card).toContainText("Off.");
});
