/**
 * Second-screen planning studio (1.31.0): the pop-out opens from the
 * schedule page and takes its schedule over the window channel (no second
 * server pass), then its floating tools find, fit, zoom, change row density,
 * filter links, compare baselines and steer from the overview strip, and a
 * task picked on either screen is picked on the other.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/gantt-studio.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { pressTool } from "./schedule-menus";

/** Two phases, a chain across them, and a stray task far away in time. */
function programme(s: string) {
  return [
    "ID,Name,WBS,Parent,Start,Finish,%,Predecessors",
    `1,${s} Phase A,1,,2026-03-02,2026-03-27,0,`,
    `2,${s} Survey,1.1,1,2026-03-02,2026-03-06,100,`,
    `3,${s} Excavate,1.2,1,2026-03-09,2026-03-20,40,2FS`,
    `4,${s} Footings,1.3,1,2026-03-23,2026-03-27,0,3FS`,
    `5,${s} Phase B,2,,2026-03-30,2026-05-29,0,`,
    `6,${s} Frame,2.1,5,2026-03-30,2026-04-24,0,4FS`,
    `7,${s} Roof,2.2,5,2026-04-27,2026-05-08,0,6FS+2d`,
    `8,${s} Handover,2.3,5,2026-05-29,2026-05-29,0,7FS`,
    `9,${s} Defects period,3,,2027-05-03,2027-05-28,0,8FS`,
  ].join("\n");
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "d3serv@outlook.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const mfa = page.getByLabel("Authenticator code");
  try {
    await mfa.waitFor({ timeout: 5_000 });
    await mfa.fill("123456");
    await page.getByRole("button", { name: "Verify" }).click();
  } catch {
    /* no second step */
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

async function importProgramme(page: Page, stamp: string) {
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(programme(stamp)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 30_000 });
  return new URL(page.url()).pathname.split("/")[2]!;
}

// While the page streams in, a hidden copy of the board can exist for a moment.
const board = (p: Page) => p.locator("[data-gantt-board]").filter({ visible: true });
const px = async (p: Page) => Number(await board(p).getAttribute("data-gantt-px"));

test("second screen: shared schedule, find, fit, zoom, density, links, overview, sync", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1500, height: 950 });
  await login(page);
  const stamp = `ST${Date.now().toString().slice(-6)}`;
  const project = await importProgramme(page, stamp);
  await page.goto(`/projects/${project}/schedule`);
  await expect(board(page)).toBeVisible({ timeout: 30_000 });

  // Count schedule fetches (server actions) the pop-out makes while opening.
  const popActions: string[] = [];
  const [pop] = await Promise.all([
    context.waitForEvent("page"),
    pressTool(page, "gantt-open-popout"),
  ]);
  pop.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) popActions.push(r.url());
  });
  await pop.setViewportSize({ width: 1500, height: 950 });
  expect(new URL(pop.url()).searchParams.get("from")).toBe("main");

  const studio = pop.getByTestId("gantt-studio");
  await expect(studio).toBeVisible({ timeout: 30_000 });
  await expect(board(pop)).not.toHaveAttribute("data-gantt-awaiting", "true", { timeout: 30_000 });
  await expect(pop.getByTestId("gantt-studio-sync")).toHaveAttribute("data-sync", "linked", {
    timeout: 15_000,
  });
  // The schedule came from the schedule window: every row is there.
  await expect(pop.locator(`[data-testid^="gantt-row-"]`)).toHaveCount(9, { timeout: 15_000 });
  // Docked: the schedule window shows only its table.
  await expect(page.getByTestId("gantt-chart-pane")).toHaveCount(0);

  // Find by name: picks the task here and in the schedule window.
  const search = pop.getByTestId("gantt-studio-search");
  await search.fill(`${stamp} Roof`);
  const result = pop.getByTestId("gantt-studio-result");
  await expect(result).toHaveCount(1);
  await search.press("Enter");
  const roofRow = pop.locator("[data-gantt-selected=true]");
  await expect(roofRow).toHaveCount(1);
  const roofId = (await roofRow.getAttribute("data-testid"))!.replace("gantt-row-", "");
  await expect(page.locator(`[data-gantt-selected=true]`)).toHaveAttribute("data-testid", `gantt-row-${roofId}`, {
    timeout: 10_000,
  });

  // Find by WBS.
  await search.fill("1.2");
  await expect(result.first()).toContainText(`${stamp} Excavate`);
  await search.press("Escape");

  // Fit project, then fit task: the task's fit is far closer in.
  await pop.getByTestId("gantt-studio-fit-project").click();
  await expect.poll(() => px(pop)).toBeLessThan(5);
  const projectPx = await px(pop);
  await pop.getByTestId("gantt-studio-fit-task").click();
  await expect.poll(() => px(pop)).toBeGreaterThan(projectPx * 5);
  // Fit phase: Phase B (Roof's phase) spans two months.
  await pop.getByTestId("gantt-studio-fit-phase").click();
  await expect.poll(() => px(pop)).toBeGreaterThan(projectPx);

  // Zoom presets and the keyboard.
  await pop.getByTestId("gantt-studio-zoom-week").click();
  await expect.poll(() => px(pop)).toBe(14);
  await pop.locator("body").press("+");
  await expect.poll(() => px(pop)).toBe(21);
  await pop.locator("body").press("-");
  await expect.poll(() => px(pop)).toBe(14);

  // Row density: dense rows are 22 px; dates are unchanged. (The bar, not
  // its link warning: Roof starts before its FS+2d link allows.)
  const roofBar = pop.getByRole("button", { name: new RegExp(`^${stamp} Roof: .*% complete`) });
  const before = await roofBar.getAttribute("aria-label");
  await pop.getByTestId("gantt-studio-density").click();
  await pop.getByTestId("gantt-studio-density-dense").click();
  await expect(board(pop)).toHaveAttribute("data-gantt-row-h", "22");
  await pop.keyboard.press("Escape");
  await expect(roofBar).toHaveAttribute("aria-label", before!);

  // Links: the selected task's own predecessors and successors only.
  await pop.getByTestId("gantt-studio-links").click();
  await pop.getByTestId("gantt-studio-links-neighbours").click();
  await pop.keyboard.press("Escape");
  const layer = pop.getByTestId("gantt-links");
  await expect(layer).toHaveAttribute("data-gantt-link-mode", "neighbours");
  await expect(pop.locator("[data-gantt-link]")).toHaveCount(2);

  // Baseline comparison: imported dates are the baseline; nothing late yet.
  await pop.getByTestId("gantt-studio-baseline").click();
  await expect(pop.getByTestId("gantt-studio-next-slip")).toBeVisible();
  await pop.keyboard.press("Escape");

  // Overview strip: clicking its right end scrolls the chart there.
  const minimap = pop.getByTestId("gantt-minimap");
  await expect(minimap).toBeVisible();
  const pane = pop.getByTestId("gantt-chart-pane");
  const box = (await minimap.boundingBox())!;
  await pop.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  await expect.poll(() => pane.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);

  // Fold the tools away and back.
  await pop.getByTestId("gantt-studio-toggle").last().click();
  await expect(studio).toHaveAttribute("data-studio-collapsed", "true");
  await pop.getByTestId("gantt-studio-toggle").click();
  await expect(studio).toHaveAttribute("data-studio-collapsed", "false");

  // Opening, finding, fitting and zooming never asked the server for the schedule.
  const perf = await pop.evaluate(() => (window as unknown as { __pmtuGanttPerf?: Record<string, number> }).__pmtuGanttPerf);
  expect(perf?.fetches ?? 0).toBe(0);
  expect(perf?.snapshotsApplied ?? 0).toBeGreaterThanOrEqual(1);

  // A task picked in the schedule window is picked on the second screen.
  const surveyRow = page.locator('[data-testid^="gantt-row-"]', { hasText: `${stamp} Survey` }).first();
  const surveyId = (await surveyRow.getAttribute("data-testid"))!.replace("gantt-row-", "");
  await surveyRow.click({ position: { x: 120, y: 10 } });
  await expect(pop.locator("[data-gantt-selected=true]")).toHaveAttribute("data-testid", `gantt-row-${surveyId}`, {
    timeout: 10_000,
  });
  expect(popActions.length, `pop-out server actions: ${popActions.join(", ")}`).toBeLessThanOrEqual(3);
});
