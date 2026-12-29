/**
 * Part-day dates (1.25):
 * - a Project XML with task times and a 4 h lag imports with its times and
 *   turns on Part-day scheduling;
 * - bars start and end inside their days in Day zoom, and the Hours zoom
 *   shows the shifts;
 * - the 4 h lag shows in hours;
 * - typing "4h" as the predecessor's duration moves its automatic
 *   successor, which still waits four working hours.
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3011 DOCKER_NETWORK=host scripts/e2e-docker.sh e2e/part-day.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { shownDate } from "./shown-date";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

const HOLIDAYS = new Set(["01-01", "03-30", "05-30", "06-19", "08-01", "08-31", "09-24", "12-25", "12-26"]);

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

/** A Monday at least a week out with two holiday-free weeks after it. */
function quietMonday(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  for (;;) {
    let clear = true;
    for (let i = 0; i < 14 && clear; i++) if (HOLIDAYS.has(iso(d, i).slice(5))) clear = false;
    if (clear) return d;
    d.setUTCDate(d.getUTCDate() + 7);
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-03-01" → "01 Mar 2027", as the Gantt's bar labels write it. */
function day(isoDate: string) {
  const [y, m, d] = isoDate.split("-");
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

/**
 * Inspect formwork: Monday 08:00–10:00 (2 h). Pour slab follows it with a
 * 4 h lag: 10:00–12:00 and 13:00–15:00 of waiting, then 4 h of work from
 * Monday 15:00 to Tuesday 10:00. Both automatic.
 */
function projectXml(stamp: string, mon: string, tue: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>${stamp} Part days</Name>
  <MinutesPerDay>480</MinutesPerDay>
  <Tasks>
    <Task>
      <UID>1</UID><ID>1</ID><Name>${stamp} Inspect formwork</Name><Manual>0</Manual>
      <WBS>1</WBS><OutlineLevel>1</OutlineLevel>
      <Start>${mon}T08:00:00</Start><Finish>${mon}T10:00:00</Finish><Duration>PT2H0M0S</Duration>
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID><Name>${stamp} Pour slab</Name><Manual>0</Manual>
      <WBS>2</WBS><OutlineLevel>1</OutlineLevel>
      <Start>${mon}T15:00:00</Start><Finish>${tue}T10:00:00</Finish><Duration>PT4H0M0S</Duration>
      <PredecessorLink>
        <PredecessorUID>1</PredecessorUID><Type>1</Type>
        <LinkLag>2400</LinkLag><LagFormat>5</LagFormat>
      </PredecessorLink>
    </Task>
  </Tasks>
</Project>`;
}

/** The Gantt bar (role=button) whose label starts with the task title. */
function bar(page: Page, title: string): Locator {
  return page.locator(`[role="button"][aria-label^="${title}:"]`).first();
}

async function taskId(page: Page, title: string) {
  const row = page.locator('[data-testid^="gantt-row-"]').filter({ hasText: title }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return (await row.getAttribute("data-testid"))!.replace("gantt-row-", "");
}

async function openTask(page: Page, id: string, title: string) {
  await expect(async () => {
    await page.getByTestId(`gantt-row-${id}`).getByRole("button", { name: title, exact: true }).click();
    await expect(page.getByRole("dialog", { name: title }).getByTestId("task-scheduling")).toBeVisible({
      timeout: 5_000,
    });
  }).toPass({ timeout: 60_000 });
  return page.getByRole("dialog", { name: title });
}

async function closeTask(drawer: Locator) {
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
}

async function box(loc: Locator) {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  if (!b) throw new Error("bar not drawn");
  return b;
}

test("part-day dates: import with times, Day and Hours zoom bars, a 4 h lag that moves an automatic successor", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `PD${Date.now().toString().slice(-6)}`;
  const A = `${stamp} Inspect formwork`;
  const B = `${stamp} Pour slab`;
  const monDate = quietMonday();
  const mon = iso(monDate);
  const tue = iso(monDate, 1);

  // A fresh project from a Project XML with times.
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.xml`,
    mimeType: "text/xml",
    buffer: Buffer.from(projectXml(stamp, mon, tue)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  // The import turned Part-day scheduling on.
  await page.goto(`/projects/${projectId}/settings`);
  await expect(page.getByTestId("part-day-scheduling-toggle")).toBeChecked({ timeout: 30_000 });

  // Day zoom: the times are on the bars' labels, and the bars sit inside their days.
  await page.goto(`/projects/${projectId}/schedule?zoom=day`);
  const aId = await taskId(page, A);
  const bId = await taskId(page, B);
  await expect(bar(page, A)).toHaveAttribute("aria-label", new RegExp(`${day(mon)} to ${day(mon)} 10:00`));
  await expect(bar(page, B)).toHaveAttribute("aria-label", new RegExp(`${day(mon)} 15:00 to ${day(tue)} 10:00`));
  const dayPx = 34;
  // Measured until they agree: bringing the second bar into view can scroll the first one's position away.
  let a1 = await box(bar(page, A));
  let b1 = await box(bar(page, B));
  await expect(async () => {
    a1 = await box(bar(page, A));
    b1 = await box(bar(page, B));
    expect(await box(bar(page, A))).toEqual(a1);
  }).toPass({ timeout: 15_000 });
  // 2 of Monday's 8 working hours; Pour slab starts 6 h into Monday and ends 2 h into Tuesday.
  expect(a1.width).toBeGreaterThan(dayPx * 0.25 - 2);
  expect(a1.width).toBeLessThan(dayPx * 0.25 + 2);
  expect(b1.x - a1.x).toBeGreaterThan(dayPx * 0.75 - 2);
  expect(b1.x - a1.x).toBeLessThan(dayPx * 0.75 + 2);
  expect(b1.width).toBeGreaterThan(dayPx * 0.5 - 2);
  expect(b1.width).toBeLessThan(dayPx * 0.5 + 2);
  await page.screenshot({ path: "test-results/part-day-3-day-zoom-bars.png" });

  // The Hours zoom: 16 px an hour, off-shift hours shaded.
  await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Hours" }).click();
  await expect(page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Hours" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(page.locator("[data-off-shift]").first()).toBeAttached();
  await expect(async () => {
    const a2 = await box(bar(page, A));
    const b2 = await box(bar(page, B));
    expect(Math.abs(a2.width - 32)).toBeLessThan(3);
    // Monday 08:00 → 15:00 is seven clock hours.
    expect(Math.abs(b2.x - a2.x - 7 * 16)).toBeLessThan(3);
  }).toPass({ timeout: 15_000 });
  await bar(page, B).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/part-day-2-hours-zoom.png" });
  await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Day" }).click();

  // The lag is in hours on Pour slab's predecessor.
  let drawer = await openTask(page, bId, B);
  const lag = drawer.locator("#task-predecessors").getByLabel("Lag hours");
  await expect(lag).toHaveValue("4");
  await expect(drawer.locator("#task-predecessors").getByLabel("Lag unit")).toHaveValue("h");
  await drawer.locator("#task-predecessors").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/part-day-4a-hour-lag.png" });
  await closeTask(drawer);

  // Inspect formwork becomes a 4 h job: type the duration.
  drawer = await openTask(page, aId, A);
  await expect(drawer.getByTestId("task-current-dates")).toContainText(`${shownDate(mon)} → ${shownDate(mon)}, 10:00`);
  await expect(drawer.getByTestId("task-duration")).toHaveText("2h");
  await drawer.getByRole("button", { name: "Edit dates" }).click();
  await expect(drawer.getByLabel("Start time")).toBeVisible();
  await drawer.getByLabel("Duration", { exact: true }).fill("4h");
  await drawer.getByLabel("Reason for date change").fill("Inspection needs the whole morning");
  await drawer.getByRole("button", { name: "Save dates" }).click();
  await expect(drawer.getByTestId("task-current-dates")).toContainText(`${shownDate(mon)} → ${shownDate(mon)}, 12:00`, {
    timeout: 30_000,
  });
  await expect(drawer.getByTestId("task-duration")).toHaveText("4h");
  await drawer.getByTestId("task-current-dates").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/part-day-1-four-hour-task.png" });
  await closeTask(drawer);

  // Pour slab followed: 12:00 + 4 working hours of lag = Monday 17:00, so it
  // starts Tuesday 08:00 and its 4 h end at 12:00.
  await expect(bar(page, B)).toHaveAttribute("aria-label", new RegExp(`${day(tue)} to ${day(tue)} 12:00`), {
    timeout: 30_000,
  });
  drawer = await openTask(page, bId, B);
  await expect(drawer.getByTestId("task-current-dates")).toContainText(`${shownDate(tue)} → ${shownDate(tue)}, 12:00`);
  await closeTask(drawer);
  await bar(page, B).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/part-day-4-lag-moved-successor.png" });
});
