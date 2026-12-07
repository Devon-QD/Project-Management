import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

import { sampleMspXml } from "../src/modules/schedule/import/msp-xml";
import { sampleP6Xer } from "../src/modules/schedule/import/p6-xer";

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
    /* already signed in */
  }
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible({
    timeout: 20_000,
  });
}

async function walkWizard(
  page: import("@playwright/test").Page,
  file: { name: string; mimeType: string; buffer: Buffer },
  confirmName: string,
  opts?: { mode?: "append" | "match" | "replace" }
) {
  const wizard = page.getByTestId("msp-import-wizard");
  await expect(wizard).toBeVisible();
  await wizard.locator('input[type="file"]').setInputFiles(file);
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 15_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  // A project with imported tasks opens in match (1.49.0): pick the mode.
  if (opts?.mode) {
    await wizard.getByRole("radio", { name: new RegExp(`^${opts.mode}`) }).first().check();
  }
  if (opts?.mode === "match") {
    // Asked once per project: whose progress counts.
    const fromFile = wizard.getByRole("radio", { name: /^The schedule file/ }).first();
    if (await fromFile.count()) await fromFile.check();
  }
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  if (opts?.mode === "replace") {
    await wizard.getByLabel("Type REPLACE to confirm").fill("REPLACE");
  }
  await wizard.getByRole("button", { name: confirmName }).click();
}

/** Schedule page: Import ▾ → Import schedule… */
async function openImport(page: import("@playwright/test").Page) {
  await page.getByTestId("schedule-import-menu").click();
  await page.getByRole("menuitem", { name: /Import schedule/ }).click();
}

test.describe("Schedule import wizard", () => {
  test.describe.configure({ mode: "serial" });

  test("new project Import XML, match, replace, csv, mpp refuse, xer", async ({
    page,
  }) => {
    await loginD3serv(page);
    const stamp = `QA${Date.now().toString().slice(-6)}`;
    await page.goto("/projects/new");
    await expect(page.getByRole("heading", { name: "New project" })).toBeVisible();
    await page.getByRole("button", { name: "Import schedule" }).click();
    await expect(page.getByTestId("msp-import-wizard")).toBeVisible();
    await page.screenshot({
      path: path.join(MEDIA, "projects-new-import.png"),
      fullPage: true,
    });
    const xml = sampleMspXml(stamp);
    await walkWizard(
      page,
      { name: `${stamp}.xml`, mimeType: "text/xml", buffer: Buffer.from(xml) },
      "Create project & import"
    );
    await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 25_000 });
    await expect(page.getByRole("button", { name: `${stamp} Civil` }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: `${stamp} Mobilise` }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: `${stamp} Piling` }).first()).toBeVisible();
    const taskCount = await page.getByRole("button", { name: `${stamp} Civil` }).count();
    await page.screenshot({
      path: path.join(MEDIA, "msp-import-all.png"),
      fullPage: true,
    });

    await openImport(page);
    await walkWizard(
      page,
      {
        name: `${stamp}-match.xml`,
        mimeType: "text/xml",
        buffer: Buffer.from(xml.replace(`${stamp} Piling`, `${stamp} Piling upd`)),
      },
      // Match compares first, then applies the selected changes. The button
      // reads "Import" only while the comparison loads (and is disabled then).
      "Apply selected",
      { mode: "match" }
    );
    await expect(page.getByRole("button", { name: `${stamp} Piling upd` }).first()).toBeVisible({
      timeout: 15_000,
    });
    expect(await page.getByRole("button", { name: `${stamp} Civil` }).count()).toBe(taskCount);

    await openImport(page);
    await walkWizard(
      page,
      {
        name: `${stamp}-rep.xml`,
        mimeType: "text/xml",
        buffer: Buffer.from(sampleMspXml(`${stamp}R`)),
      },
      "Import",
      { mode: "replace" }
    );
    await expect(page.getByRole("button", { name: `${stamp}R Civil` }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: `${stamp} Civil` })).toHaveCount(0);

    await page.getByTestId("schedule-import-menu").click();
    await page.getByRole("menuitem", { name: "Undo last import" }).click();
    await expect(page.getByText(/Undid import/i)).toBeVisible({ timeout: 10_000 });

    await openImport(page);
    const csv = [
      "ID,Name,WBS,Parent,Start,Finish,%,Predecessors,Resource,Constraint",
      `1,${stamp} CSV Civil,1,,2026-03-02,2026-03-20,10,,,`,
      `2,${stamp} CSV Pile,1.1,1,2026-03-09,2026-03-20,0,1FS+2d,Crew,SNET`,
    ].join("\n");
    await walkWizard(
      page,
      { name: `${stamp}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv) },
      "Import",
      { mode: "append" }
    );
    await expect(page.getByRole("button", { name: `${stamp} CSV Pile` }).first()).toBeVisible({
      timeout: 15_000,
    });

    await openImport(page);
    const wizard = page.getByTestId("msp-import-wizard");
    await wizard.locator('input[type="file"]').setInputFiles({
      name: "junk.mpp",
      mimeType: "application/octet-stream",
      buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 1, 2, 3, 4]),
    });
    await expect(wizard.locator(".text-destructive")).toContainText(
      /convert failed|unreadable|not emit|no XML/i,
      { timeout: 20_000 }
    );
    await page.keyboard.press("Escape");

    await openImport(page);
    const mppBuf = fs.readFileSync(
      path.join(__dirname, "../fixtures/schedule/mpp9task.mpp")
    );
    await walkWizard(
      page,
      {
        name: "mpp9task.mpp",
        mimeType: "application/vnd.ms-project",
        buffer: mppBuf,
      },
      "Import",
      { mode: "append" }
    );
    await expect(page.getByRole("button", { name: /Task #1/ }).first()).toBeVisible({
      timeout: 15_000,
    });

    await openImport(page);
    await walkWizard(
      page,
      {
        name: `${stamp}.xer`,
        mimeType: "text/plain",
        buffer: Buffer.from(sampleP6Xer(`${stamp}X`)),
      },
      "Import",
      { mode: "append" }
    );
    await expect(page.getByRole("button", { name: `${stamp}X Mobilise` }).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
