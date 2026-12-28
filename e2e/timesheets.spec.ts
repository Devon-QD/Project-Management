/**
 * Timesheets + presence, end to end on the demo project (first-empty seed).
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/timesheets.spec.ts
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const PROJECT = "00000000-0000-4000-8000-000000000501";
// A fresh Monday per run so totals and "copy previous day" start empty.
const addDaysIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const WEEK = addDaysIso("2030-01-07", 7 * (Math.floor(Date.now() / 1000) % 2000));
const DAY_LABEL = new Date(`${WEEK}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

async function asUser(browser: Browser, email: string, password: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, email, password);
  return { ctx, page };
}

test("log hours, approve, export, and see who else is on the sheet", async ({ browser }) => {
  const admin = await asUser(browser, "d3serv@outlook.com", "Password1");
  const page = admin.page;
  await page.goto(`/projects/${PROJECT}/field/timesheets?week=${WEEK}`);
  await expect(page.getByTestId("timesheet-week")).toContainText(DAY_LABEL);

  const stamp = `Crew ${Date.now().toString().slice(-5)}`;
  const form = page.getByTestId("timesheet-add");
  await form.getByLabel("Day").selectOption(WEEK);
  await form.getByLabel("Name").fill(stamp);
  await form.getByLabel("Trade").fill("Mason");
  await form.getByLabel("Hours", { exact: true }).fill("8");
  await form.getByLabel("Overtime hours").fill("2");
  await form.getByLabel("Rate TTD per hour").fill("50");
  await form.getByRole("button", { name: "Add" }).click();

  const day = page.locator(`[data-timesheet-day="${WEEK}"]`);
  const row = day.locator("tr", { hasText: stamp });
  await expect(row).toContainText("TTD 550.00");
  await expect(row).toContainText(/draft/i);

  // Copy previous day onto Tuesday.
  await page.locator(`[data-timesheet-day="${addDaysIso(WEEK, 1)}"]`).getByRole("button", { name: "Copy previous day" }).click();
  await expect(page.locator(`[data-timesheet-day="${addDaysIso(WEEK, 1)}"] tr`, { hasText: stamp })).toBeVisible();

  await page.getByRole("button", { name: /Submit week/ }).click();
  await expect(row).toContainText(/submitted/i);
  await page.getByRole("button", { name: /Approve submitted/ }).click();
  await expect(row).toContainText(/approved/i);
  await expect(page.getByTestId("timesheet-totals")).toContainText("16");

  // Survives a reload (saved, not just client state).
  await page.reload();
  await expect(page.locator(`[data-timesheet-day="${WEEK}"] tr`, { hasText: stamp })).toContainText(/approved/i);

  const csv = await page.request.get(`/api/projects/${PROJECT}/timesheets/csv?week=${WEEK}`);
  expect(csv.ok()).toBe(true);
  const text = await csv.text();
  expect(text).toContain(stamp);
  expect(text).toContain("550");

  // Presence: a second user on the same week sees the first.
  const pm = await asUser(browser, process.env.E2E_PM_EMAIL ?? "pm@pm-tu.local", process.env.E2E_PM_PASSWORD ?? "Password123!");
  await pm.page.goto(`/projects/${PROJECT}/field/timesheets?week=${WEEK}`);
  await expect(pm.page.getByTestId("presence")).toContainText("D3serv Admin", { timeout: 20_000 });

  await admin.ctx.close();
  await pm.ctx.close();
});
