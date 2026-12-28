/**
 * Gantt links (1.10.0): hovering a bar lights its whole chain, a connector's
 * tooltip names the relationship and lag, and Show → Selected only hides
 * links until a task is picked.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/gantt-links.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import { pressDisplay } from "./schedule-menus";

/**
 * Site setup ─SS+2d→ Excavate ─FS→ Pour footings ─FF→ Cure ─FS-1d→ Frame,
 * and a side branch Site setup ─SF→ Order steel. Survey has no links.
 */
function programme(s: string) {
  return [
    "ID,Name,WBS,Parent,Start,Finish,%,Predecessors",
    `1,${s} Site setup,1,,2026-03-02,2026-03-06,100,`,
    `2,${s} Excavate,2,,2026-03-04,2026-03-13,40,1SS+2d`,
    `3,${s} Pour footings,3,,2026-03-16,2026-03-20,0,2FS`,
    `4,${s} Cure,4,,2026-03-16,2026-03-27,0,3FF`,
    `5,${s} Frame,5,,2026-03-26,2026-04-03,0,4FS-1d`,
    `6,${s} Order steel,6,,2026-02-23,2026-03-02,0,1SF`,
    `7,${s} Survey,7,,2026-03-02,2026-03-03,100,`,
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

/** Bar (not table row): its accessible name starts "<title>: ". */
function bar(page: Page, stamp: string, title: string) {
  return page.getByRole("button", { name: new RegExp(`^${stamp} ${title}: `) });
}

/** Hover a bar after any scroll settles (the Gantt drops hovers on scroll). */
async function hoverBar(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  await target.hover({ position: { x: 4, y: 6 } });
  await target.hover();
}

/**
 * Put the mouse on the connector's stroke: an elbow's box centre may be
 * empty, so walk along the path to a point that is on screen and on top.
 */
async function hoverLink(page: Page, link: Locator) {
  const hit = link.locator("[data-gantt-link-hit]");
  // The chart may be scrolled to another bar: bring the connector on screen
  // (the Gantt drops hovers on scroll, so let it settle first).
  await hit.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const pt = await hit.evaluate((el) => {
    const p = el as SVGPathElement;
    const m = p.getScreenCTM()!;
    const len = p.getTotalLength();
    for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
      const at = p.getPointAtLength(len * f);
      const x = at.x * m.a + at.y * m.c + m.e;
      const y = at.x * m.b + at.y * m.d + m.f;
      if (document.elementFromPoint(x, y) === p) return { x, y };
    }
    return null;
  });
  expect(pt, "a visible point on the connector").not.toBeNull();
  await page.mouse.move(pt!.x, pt!.y, { steps: 3 });
}

/**
 * Choose an item in the Show menu. A click can land before the page has
 * hydrated or while the menu is still opening (it ignores clicks then), so
 * open and click again until the item reports it is checked.
 */
async function pickShowItem(page: Page, testId: string) {
  const item = page.getByTestId(testId);
  await expect(async () => {
    if (!(await item.isVisible())) await pressDisplay(page, "gantt-show-menu");
    await item.click();
    await expect(item).toHaveAttribute("aria-checked", "true", { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

test("links: chain on hover, SS +2d tooltip, All / Selected only", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `GL${Date.now().toString().slice(-6)}`;
  const project = await importProgramme(page, stamp);
  await page.goto(`/projects/${project}/schedule?zoom=day`);

  const layer = page.getByTestId("gantt-links");
  const links = page.locator("[data-gantt-link]");
  const lit = page.locator('[data-gantt-link][data-chain="true"]');
  await expect(layer).toHaveAttribute("data-gantt-link-mode", "all", { timeout: 20_000 });
  // Every link drawn by default, none lit.
  await expect(links).toHaveCount(5);
  await expect(lit).toHaveCount(0);
  await expect(page.locator('[data-link-type="SS"][data-link-lag="2"]')).toHaveCount(1);
  await expect(page.locator('[data-link-type="FS"][data-link-lag="-1"]')).toHaveCount(1);
  await expect(page.locator('[data-link-type="FF"]')).toHaveCount(1);
  await expect(page.locator('[data-link-type="SF"]')).toHaveCount(1);

  // Hovering Pour footings lights the chain before and after it (transitive).
  // The first hover can land before React has hydrated the page (the
  // server-rendered Gantt is on screen first), and hydration then scrolls the
  // chart to the plan start: hover again until the chain lights.
  await expect(async () => {
    await hoverBar(page, bar(page, stamp, "Pour footings"));
    await expect(lit).toHaveCount(4, { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(page.locator('[data-link-type="SF"]')).not.toHaveAttribute("data-chain", "true");
  await expect(page.locator('[data-link-type="SS"]')).toHaveAttribute("data-chain", "true");
  await expect(page.locator('[data-link-type="FS"][data-link-lag="-1"]')).toHaveAttribute(
    "data-chain",
    "true"
  );

  // Mouse away: back to resting links.
  await page.getByTestId("gantt-table-head").hover();
  await expect(lit).toHaveCount(0);

  // Hovering the SS link: tooltip pill "SS +2d" with both task names, chain through it.
  const ss = page.locator('[data-link-type="SS"]');
  await hoverLink(page, ss);
  const tip = page.getByTestId("gantt-link-tip");
  await expect(tip).toBeVisible();
  await expect(page.getByTestId("gantt-link-tip-type")).toHaveText("SS +2d");
  await expect(page.getByTestId("gantt-link-tip-names")).toContainText(`${stamp} Site setup`);
  await expect(page.getByTestId("gantt-link-tip-names")).toContainText(`${stamp} Excavate`);
  await expect(lit).toHaveCount(4);
  await expect(page.locator('[data-link-type="SF"]')).not.toHaveAttribute("data-chain", "true");
  await page.getByTestId("gantt-table-head").hover();
  await expect(tip).toBeHidden();

  // Show → Selected only: nothing drawn until a task is picked.
  await pickShowItem(page, "gantt-links-selected");
  await page.keyboard.press("Escape");
  await page.getByTestId("gantt-table-head").hover();
  await expect(links).toHaveCount(0);
  await expect(page.getByText("Select a task to see its links")).toBeVisible();

  // Selecting Excavate draws its chain only (not the SF side branch).
  await bar(page, stamp, "Excavate").click();
  await page.getByTestId("gantt-table-head").hover();
  await expect(layer).toHaveAttribute("data-gantt-link-mode", "selected");
  await expect(links).toHaveCount(4);
  await expect(lit).toHaveCount(4);
  await expect(page.locator('[data-link-type="SF"]')).toHaveCount(0);

  // The choice is remembered for this browser.
  await page.reload();
  await expect(async () => {
    if (!(await page.getByTestId("gantt-links-selected").isVisible())) {
      await pressDisplay(page, "gantt-show-menu");
    }
    await expect(page.getByTestId("gantt-links-selected")).toHaveAttribute("aria-checked", "true", {
      timeout: 1_000,
    });
  }).toPass({ timeout: 20_000 });
  await pickShowItem(page, "gantt-links-all");
  await page.keyboard.press("Escape");
  await expect(links).toHaveCount(5);
});
