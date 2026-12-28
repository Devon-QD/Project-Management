/**
 * Import → Gantt display check for every sample schedule.
 *
 * For each file in fixtures/schedule (the same set as golden.test.ts):
 *  1. import it through the real wizard into a new project,
 *  2. check the Gantt lists every task from the golden record, in order,
 *  3. check every leaf bar's label shows the golden start → finish dates,
 *  4. compare a screenshot of the task list (the chart moves with today).
 *
 * Run against a running app (any OS, but refresh screenshots in the same
 * Playwright image CI uses so fonts match):
 *   PLAYWRIGHT_BASE_URL=http://host:3000 npx playwright test e2e/import-display.spec.ts
 *   … --update-snapshots   (after an intended display change; review the PNGs)
 */
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

const ROOT = path.join(process.cwd(), "fixtures/schedule");
const GOLDEN = path.join(ROOT, "golden");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type GoldenTask = { name: string; start: string | null; finish: string | null; summary?: boolean; milestone?: boolean };

const FILES = [
  "mpxj/task-links-project2019-mspdi.xml",
  "mpxj/task-links-project2007-mpp12.mpp",
  "mpxj/task-links-project98.mpx",
  "mpxj/percent-complete-8.4.xer",
  "mpxj/percent-complete-8.4.pmxml",
  "mpxj/project1.planner",
  "mpxj/HouseBuildingSample.gan",
  "csv/tt-programme.csv",
  "csv/us-msproject-export.csv",
  "csv/programme-two-sheets.xlsx",
];

const fmt = (iso: string) => `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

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
    /* MFA off */
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

async function importAsNewProject(page: Page, rel: string) {
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await expect(wizard).toBeVisible();
  await wizard.locator('input[type="file"]').setInputFiles(path.join(ROOT, rel));
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  // File → Mapping → Preview (what will look different) → Summary.
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.locator("[data-import-differences]")).toBeVisible();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 30_000 });
  await expect(page.getByTestId("gantt-chart-pane").first()).toBeVisible();
}

test.describe("imports display like the source file", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await login(page);
  });

  for (const rel of FILES) {
    test(rel, async ({ page }) => {
      const golden = JSON.parse(
        fs.readFileSync(path.join(GOLDEN, `${rel.replace(/\//g, "__")}.json`), "utf8")
      ) as { tasks: GoldenTask[] };
      await importAsNewProject(page, rel);

      // 2. Every task, in file order.
      const rows = page.locator('[data-testid^="gantt-row-"]');
      await expect(rows.first()).toBeVisible();
      const listed = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      let cursor = 0;
      for (const t of golden.tasks) {
        const at = listed.findIndex((row, i) => i >= cursor && row.includes(t.name));
        expect(at, `"${t.name}" missing or out of order`).toBeGreaterThanOrEqual(0);
        cursor = at + 1;
      }

      // 3. Leaf bar dates match the file (summary spans come from children).
      const seen = new Map<string, number>();
      for (const t of golden.tasks) {
        // Same-named tasks (e.g. "Task 2" ×4) are matched by occurrence.
        const nth = seen.get(t.name) ?? 0;
        seen.set(t.name, nth + 1);
        if (t.summary || !t.start || !t.finish) continue;
        // Zero-length tasks draw as milestones ("Milestone Name: …"). A bar
        // that breaks one of its links also has a warning button labelled
        // "Name: Starts …": not the bar.
        const esc = t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const bar = page
          .getByLabel(new RegExp(`^(Milestone |Summary )?${esc}:`))
          .and(page.locator(':not([data-testid^="gantt-link-warning-"])'))
          .nth(nth);
        await expect(bar, t.name).toHaveAttribute(
          "aria-label",
          new RegExp(`${fmt(t.start)} to ${fmt(t.start === t.finish || t.milestone ? t.start : t.finish)}`)
        );
      }

      // 4. Picture of the task list (outline, indent, names). It stops at the
      //    Status column: "Late 12d" and the chart both change with *today*,
      //    so bar dates are checked through their labels above instead.
      const pane = page.getByTestId("gantt-table-pane").first();
      const box = (await pane.boundingBox())!;
      const status = (await pane.getByText("Status", { exact: true }).first().boundingBox())!;
      await expect(page).toHaveScreenshot(`${rel.replace(/[/.]/g, "_")}.png`, {
        clip: { x: box.x, y: box.y, width: status.x - box.x - 4, height: Math.min(box.height, 1000 - box.y) },
        maxDiffPixelRatio: 0.01,
        animations: "disabled",
      });
    });
  }
});
