/**
 * Network diagram for a whole programme (1.44):
 * - 320 linked tasks under two phases open grouped by phase: two boxes, each
 *   with its tasks' dates and float, and one line between them;
 * - + opens a phase: its tasks get their own boxes, and only those in sight
 *   are drawn;
 * - "All tasks" shows all 320, and a box opens the task drawer.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/network-diagram.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

const PER_PHASE = 160;

/** Two phases of 160 one-day tasks in a chain; phase 2 follows phase 1. */
function programmeXml(stamp: string) {
  const out: string[] = [];
  let uid = 0;
  const task = (body: string) => {
    uid++;
    out.push(`<Task><UID>${uid}</UID><ID>${uid}</ID>${body}</Task>`);
    return uid;
  };
  let prev: number | null = null;
  for (const [p, name] of [
    [1, "Design"],
    [2, "Build"],
  ] as const) {
    task(`<Name>${stamp} ${name}</Name><WBS>${p}</WBS><OutlineLevel>1</OutlineLevel><Summary>1</Summary>`);
    for (let i = 1; i <= PER_PHASE; i++) {
      const link: string = prev ? `<PredecessorLink><PredecessorUID>${prev}</PredecessorUID><Type>1</Type></PredecessorLink>` : "";
      prev = task(
        `<Name>${stamp} ${name} ${i}</Name><WBS>${p}.${i}</WBS><OutlineLevel>2</OutlineLevel><Manual>0</Manual>` +
          `<Start>2027-03-01T08:00:00</Start><Finish>2027-03-01T17:00:00</Finish><Duration>PT8H0M0S</Duration>${link}`
      );
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>${stamp} Programme</Name>
  <StartDate>2027-03-01T08:00:00</StartDate>
  <MinutesPerDay>480</MinutesPerDay>
  <Tasks>${out.join("\n")}</Tasks>
</Project>`;
}

test("a 320-task programme opens grouped by phase, and opens up box by box", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page);
  const stamp = `ND${Date.now().toString().slice(-6)}`;

  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.xml`,
    mimeType: "application/xml",
    buffer: Buffer.from(programmeXml(stamp)),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 90_000 });
  const projectId = new URL(page.url()).pathname.split("/")[2]!;

  await page.goto(`/projects/${projectId}/tasks/dependencies`);
  await expect(page.getByRole("heading", { name: "Network diagram" })).toBeVisible({ timeout: 30_000 });
  const svg = page.getByTestId("dep-graph-svg");
  const level = page.getByTestId("dep-graph-level");
  await expect(level).toHaveValue("1");
  await expect(svg).toHaveAttribute("data-boxes", "2");
  const design = svg.locator(`[data-testid="dep-graph-node"][data-group="${PER_PHASE}"]`).filter({ hasText: `${stamp} Design` });
  await expect(design).toHaveCount(1);
  await expect(design).toContainText(`${PER_PHASE} tasks`);
  await expect(design.locator('[data-field="start"]')).toContainText("1 Mar 27");
  await expect(design.locator('[data-field="float"]')).toContainText("0 days");
  await expect(svg.locator("[data-edge]")).toHaveCount(1);
  await page.screenshot({ path: "test-results/network-1-phases.png" });

  // Open Design: its 160 tasks, and Build still one box.
  await design.getByTestId("dep-graph-open-group").click();
  await expect(svg).toHaveAttribute("data-boxes", String(PER_PHASE + 1));
  const drawn = Number(await svg.getAttribute("data-drawn"));
  expect(drawn).toBeGreaterThan(0);
  expect(drawn).toBeLessThan(PER_PHASE);
  await expect(page.getByTestId("dep-graph-opened")).toContainText(`${stamp} Design`);
  const first = svg.locator('[data-testid="dep-graph-node"]').filter({ hasText: `${stamp} Design 1` }).first();
  await expect(first.locator('[data-field="duration"]')).toContainText("1 day");
  await expect(first.locator('[data-field="finish"]')).toContainText("Mar 27");
  await page.screenshot({ path: "test-results/network-2-opened.png" });

  // Every task.
  await level.selectOption("0");
  await expect(svg).toHaveAttribute("data-boxes", String(PER_PHASE * 2));
  await first.click();
  await expect(page).toHaveURL(/[?&]task=/);
  await expect(page.getByRole("dialog", { name: `${stamp} Design 1` })).toBeVisible({ timeout: 30_000 });
});
