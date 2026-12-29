/**
 * Levelling hour by hour (1.42):
 * - two 4 h lifts at Monday 08:00 on one crane crew, from Project XML;
 * - the levelling dialog starts on "Hour by hour" for this part-day project;
 * - the preview moves the lower-priority lift to 13:00 the same day, with
 *   its times and why; Apply sets them, and its date history says why.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/level-hours.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { shownDate } from "./shown-date";

import { pressTool } from "./schedule-menus";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

const HOLIDAYS = new Set(["01-01", "03-30", "05-30", "06-19", "08-01", "08-31", "09-24", "12-25", "12-26"]);

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

/** A Monday at least a week out, with no holiday that week. */
function quietMonday(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  for (;;) {
    let clear = true;
    for (let i = 0; i < 7 && clear; i++) if (HOLIDAYS.has(iso(d, i).slice(5))) clear = false;
    if (clear) return d;
    d.setUTCDate(d.getUTCDate() + 7);
  }
}

function projectXml(stamp: string, mon: string) {
  const lift = (uid: number, name: string, priority: number) => `
    <Task>
      <UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name><Manual>1</Manual>
      <WBS>${uid}</WBS><OutlineLevel>1</OutlineLevel><Priority>${priority}</Priority>
      <Start>${mon}T08:00:00</Start><Finish>${mon}T12:00:00</Finish><Duration>PT4H0M0S</Duration>
    </Task>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>${stamp} Lifts</Name>
  <MinutesPerDay>480</MinutesPerDay>
  <Tasks>${lift(1, `${stamp} Lift A`, 800)}${lift(2, `${stamp} Lift B`, 500)}
  </Tasks>
  <Resources>
    <Resource><UID>1</UID><ID>1</ID><Name>${stamp} Crane crew</Name><Type>1</Type><MaxUnits>1</MaxUnits></Resource>
  </Resources>
  <Assignments>
    <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
    <Assignment><UID>2</UID><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
  </Assignments>
</Project>`;
}

test("hour by hour moves the second morning lift to 13:00, and Apply keeps the times", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `LH${Date.now().toString().slice(-6)}`;
  const mon = iso(quietMonday());
  const B = `${stamp} Lift B`;

  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.xml`,
    mimeType: "application/xml",
    buffer: Buffer.from(projectXml(stamp, mon)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // The dialog starts hour by hour: this project has part-day tasks.
  await pressTool(page, "schedule-resources-open");
  await page.getByTestId("level-resources-open").click();
  const dialog = page.getByTestId("level-dialog");
  const basis = dialog.getByTestId("level-basis");
  await expect(basis.getByLabel("Hour by hour")).toBeChecked({ timeout: 20_000 });
  await dialog.getByTestId("level-preview").click();
  const moves = dialog.getByTestId("level-moves");
  await expect(moves).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByTestId("level-headline")).toContainText("1 task delayed");
  await expect(dialog.getByTestId("level-headline")).toContainText("hour by hour");
  const row = moves.locator("[data-level-move]").filter({ has: page.locator("td:first-child", { hasText: B }) });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("08:00–12:00");
  await expect(row).toContainText("13:00–17:00");
  await expect(row).toContainText(`Delayed 4 hours (to 13:00): ${stamp} Crane crew busy on '${stamp} Lift A' until 12:00`);
  await page.screenshot({ path: "test-results/level-hours-1-preview.png" });
  await dialog.getByTestId("level-apply").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // Lift B now runs 13:00 to the end of Monday, and its history says why.
  await page.goto(`/projects/${projectId}/tasks`);
  const href = await page.getByRole("link", { name: B }).first().getAttribute("href");
  await page.goto(href!);
  const drawer = page.getByRole("dialog", { name: B });
  await expect(drawer.getByTestId("task-current-dates")).toContainText(`${shownDate(mon)}, 13:00 → ${shownDate(mon)}`, { timeout: 30_000 });
  await expect(drawer.locator("#task-schedule").getByText(/Resource levelling: Delayed 4 hours \(to 13:00\)/)).toBeVisible({
    timeout: 30_000,
  });
  await page.screenshot({ path: "test-results/level-hours-2-applied.png" });
});
