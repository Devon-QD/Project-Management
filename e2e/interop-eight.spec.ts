import { expect, test } from "@playwright/test";

import { pressTool } from "./schedule-menus";
import path from "node:path";

const MEDIA = path.join(process.cwd(), "test-results", "media");

async function loginD3serv(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const mfa = page.getByLabel("Authenticator code");
  try {
    await mfa.waitFor({ timeout: 8_000 });
    await mfa.fill("123456");
    await page.getByRole("button", { name: "Verify" }).click();
  } catch {
    /* MFA off */
  }
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible({
    timeout: 20_000,
  });
}

test.describe("Interop eight consider items", () => {
  test.describe.configure({ mode: "serial" });

  test("CSV remap, CPM overlay, heatmap, actual dates, export confirm", async ({
    page,
  }) => {
    await loginD3serv(page);
    const stamp = `IE${Date.now().toString().slice(-6)}`;
    await page.goto("/projects/new");
    await expect(
      page.getByRole("heading", { name: "New project" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Import schedule" }).click();
    const wizard = page.getByTestId("msp-import-wizard");
    await expect(wizard).toBeVisible();

    const csv = [
      "Job,From,Until,Who,Pred,ActStart",
      `${stamp} Mobilise,2026-02-02,2026-02-06,Crew,,2026-02-02`,
      `${stamp} Piling,2026-02-02,2026-02-20,Crew,1FS,`,
    ].join("\n");
    await wizard.locator('input[type="file"]').setInputFiles({
      name: `${stamp}-contractor.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({
      timeout: 15_000,
    });
    await expect(wizard.locator("[data-csv-remap='true']")).toBeVisible();
    await wizard.locator("[data-csv-remap='title']").selectOption("Job");
    await wizard.locator("[data-csv-remap='start']").selectOption("From");
    await wizard.locator("[data-csv-remap='finish']").selectOption("Until");
    await wizard.locator("[data-csv-remap='resource']").selectOption("Who");
    await wizard
      .locator("[data-csv-remap='predecessors']")
      .selectOption("Pred");
    await wizard
      .locator("[data-csv-remap='actualStart']")
      .selectOption("ActStart");
    await wizard.getByRole("button", { name: "Next" }).click();
    await expect(wizard.getByText(`${stamp} Piling`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(wizard.locator("[data-cpm-delta]").first()).toBeVisible();
    const ack = wizard.getByLabel("Acknowledge unsupported fields");
    if (await ack.count()) await ack.check();
    await wizard.getByRole("button", { name: "Next" }).click();
    if (await ack.count()) await ack.check();
    await wizard
      .getByRole("button", { name: "Create project & import" })
      .click();
    await expect(page).toHaveURL(/\/projects\/.+\/schedule/, {
      timeout: 25_000,
    });
    await expect(
      page.getByRole("button", { name: `${stamp} Piling` }).first()
    ).toBeVisible();
    await expect(page.locator("[data-overalloc-heatmap]")).toContainText(
      /overalloc/i
    );
    // The page may still be hydrating: click again until the panel opens.
    await expect(async () => {
      if (!(await page.getByRole("dialog").isVisible())) {
        await page.getByRole("button", { name: `${stamp} Mobilise` }).first().click({ timeout: 3_000 });
      }
      await expect(page.getByLabel("Actual start")).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 40_000 });
    // The task panel covers the right end of the toolbar: close it first.
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await pressTool(page, "[data-msp-export]");
    await expect(page.locator("[data-export-confirm]")).toBeVisible();
    await expect(page.locator("[data-export-confirm]")).toContainText(
      /Stays in EdgeProjects/i
    );
    await page.screenshot({
      path: path.join(MEDIA, "interop-eight.png"),
      fullPage: true,
    });
    // 1.34: the XML is checked for Microsoft Project as it downloads.
    const download = page.waitForEvent("download");
    await page.locator("[data-export-confirm-go]").click();
    expect((await download).suggestedFilename()).toMatch(/\.xml$/);
    const check = page.getByTestId("project-check");
    await expect(check).toContainText("Checked for Microsoft Project: no problems found", { timeout: 20_000 });
    await expect(check).toHaveAttribute("data-project-check", "clean");
    await expect(check).toContainText(/\d+ tasks?, \d+ links?, 1 calendar/);
  });
});
