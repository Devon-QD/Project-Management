/**
 * Handover and presence (1.13.0), two people on one project:
 * - Kevin (PM) adds a handover note linked to a task on the Schedule tab;
 * - Anya (Admin) opens the project's Tasks tab: the card is open with the
 *   note and a "new since your last visit" dot, and Kevin's avatar shows in
 *   the header with the tab he is on (and Kevin sees Anya);
 * - Anya folds and opens the card; folded is remembered across a reload and
 *   the dot is gone once she has seen the note;
 * - Kevin adds a second note and marks the first done: Anya's card follows
 *   live; when Kevin leaves the project his avatar goes from Anya's header.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/handover-presence.spec.ts
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!";

async function signIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 950 },
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  return page;
}

function nextMonday(): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function iso(d: Date, addDays = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + addDays);
  return x.toISOString().slice(0, 10);
}

/** Off the overview the notes are behind the header's Handover button. */
async function openHandover(page: Page) {
  await expect(async () => {
    const card = page.getByTestId("handover-card");
    if (!(await card.isVisible())) await page.getByTestId("handover-open").click();
    await expect(card).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}

test("handover notes and live presence between two people", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const stamp = `HO${Date.now().toString().slice(-6)}`;
  const kevin = await signIn(browser, "pm@pm-tu.local");

  // Kevin imports a two-task plan into a new project (he is its PM).
  const mon = nextMonday();
  const csv = [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Pour slab,2,${iso(mon, 7)},${iso(mon, 11)},0,1`,
  ].join("\n");
  await kevin.goto("/projects/new");
  await kevin.getByRole("button", { name: "Import schedule" }).click();
  const wizard = kevin.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({
    timeout: 30_000,
  });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(kevin).toHaveURL(/\/projects\/.+\/schedule/, {
    timeout: 60_000,
  });
  const projectId = new URL(kevin.url()).pathname.split("/")[2]!;

  // No notes yet: the card is folded and says so.
  await openHandover(kevin);
  const kCard = kevin.getByTestId("handover-card");
  await expect(kCard).toHaveAttribute("data-collapsed", "true", {
    timeout: 30_000,
  });
  await expect(kCard.getByTestId("handover-toggle")).toContainText(
    "No open notes"
  );

  // Kevin leaves a note about Pour slab. (A dev server can still be
  // hydrating the page: click again until the form opens.)
  const form = kCard.getByTestId("handover-form");
  await expect(async () => {
    await kCard.getByTestId("handover-add").click();
    await expect(form).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await form
    .getByLabel("Handover note")
    .fill("Hold the slab pour until the vendor confirms receipt.");
  await form.getByTestId("handover-link-task").click();
  await form
    .getByRole("combobox", { name: "Find a task to link" })
    .fill("pour");
  await form
    .getByRole("option", { name: new RegExp(`${stamp} Pour slab`) })
    .click();
  await expect(form.getByTestId("handover-task-chip")).toContainText(
    `${stamp} Pour slab`
  );
  await form.getByTestId("handover-submit").click();
  const kNote = kCard
    .getByTestId("handover-note")
    .filter({ hasText: "Hold the slab pour" });
  await expect(kNote).toBeVisible();
  await expect(kNote.getByTestId("handover-note-task")).toHaveText(
    `${stamp} Pour slab`
  );
  // His own note is not new to him.
  await expect(kNote.getByTestId("handover-note-new")).toHaveCount(0);

  // Anya opens the project's Tasks tab.
  const anya = await signIn(browser, "admin@pm-tu.local");
  await anya.goto(`/projects/${projectId}/tasks`);
  await openHandover(anya);
  const aCard = anya.getByTestId("handover-card");
  // Each fold or unfold is saved in the background; count the finished saves.
  let foldSaves = 0;
  anya.on("requestfinished", (r) => {
    const body = r.postData() ?? "";
    if (
      r.method() === "POST" &&
      r.headers()["next-action"] &&
      body.includes('"projectId"') &&
      /"collapsed":(true|false)/.test(body)
    ) {
      foldSaves += 1;
    }
  });
  await expect(aCard).toHaveAttribute("data-collapsed", "false", {
    timeout: 30_000,
  });
  await expect(aCard.getByTestId("handover-new")).toHaveText(/1 new/);
  const aNote = aCard
    .getByTestId("handover-note")
    .filter({ hasText: "Hold the slab pour" });
  await expect(aNote).toBeVisible();
  await expect(aNote).toContainText("Kevin Ramdial");
  await expect(aNote.getByTestId("handover-note-new")).toBeVisible();

  // Each sees the other in the header, with the tab they are on.
  const kevinAvatar = anya
    .getByTestId("project-workspace-header")
    .locator("..")
    .getByTestId("presence-avatar")
    .filter({ has: anya.locator('[data-slot="role-avatar"]') });
  await expect(anya.getByTestId("project-presence")).toBeVisible({
    timeout: 20_000,
  });
  await expect(kevinAvatar).toHaveCount(1);
  await expect(kevinAvatar).toHaveAttribute(
    "aria-label",
    "Kevin Ramdial is viewing Plan · Gantt"
  );
  await kevinAvatar.hover();
  await expect(anya.locator('[data-slot="tooltip-content"]')).toContainText(
    "Viewing Plan · Gantt"
  );
  await expect(kevin.getByTestId("presence-avatar")).toHaveAttribute(
    "aria-label",
    "Anya Admin is viewing Plan · Table",
    { timeout: 20_000 }
  );

  // Anya folds the card: the note hides and the dot clears; she opens it again.
  await aCard.getByTestId("handover-toggle").click();
  await expect(aCard).toHaveAttribute("data-collapsed", "true");
  await expect(aNote).toBeHidden();
  await expect(aCard.getByTestId("handover-new")).toHaveCount(0);
  await expect(aCard.getByTestId("handover-toggle")).toContainText("1 open");
  await aCard.getByTestId("handover-toggle").click();
  await expect(aCard).toHaveAttribute("data-collapsed", "false");
  await expect(aNote).toBeVisible();

  // Folded is remembered for her; after a reload nothing is new any more.
  // The page sends its saves one at a time, so wait for all three folds and
  // unfolds to be saved: a reload would drop one that has not been sent yet.
  await aCard.getByTestId("handover-toggle").click();
  await expect(aCard).toHaveAttribute("data-collapsed", "true");
  await expect.poll(() => foldSaves, { timeout: 30_000 }).toBe(3);
  await anya.reload();
  await openHandover(anya);
  await expect(aCard).toHaveAttribute("data-collapsed", "true", {
    timeout: 30_000,
  });
  await expect(aCard.getByTestId("handover-new")).toHaveCount(0);
  // Just reloaded: the page may still be hydrating, so click until it opens.
  await expect(async () => {
    if ((await aCard.getAttribute("data-collapsed")) === "true") {
      await aCard.getByTestId("handover-toggle").click();
    }
    await expect(aNote).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(aNote.getByTestId("handover-note-new")).toHaveCount(0);
  // Kevin's card is still open: her choice is hers.
  await expect(kCard).toHaveAttribute("data-collapsed", "false");

  // Kevin adds another note and marks the first done; Anya's card follows.
  await kCard.getByTestId("handover-add").click();
  await kCard.getByLabel("Handover note").fill("Gate code changes on Monday.");
  await kCard.getByTestId("handover-submit").click();
  await expect(
    kCard.getByTestId("handover-note").filter({ hasText: "Gate code" })
  ).toBeVisible({ timeout: 20_000 });
  await kNote.getByTestId("handover-done").click();
  await expect(kNote).toHaveAttribute("data-state", "done");

  const aGate = aCard
    .getByTestId("handover-note")
    .filter({ hasText: "Gate code" });
  await expect(aGate).toBeVisible({ timeout: 20_000 });
  await expect(aGate.getByTestId("handover-note-new")).toBeVisible();
  await expect(aNote).toHaveAttribute("data-state", "done", {
    timeout: 20_000,
  });
  await expect(aNote).toContainText("Done by Kevin Ramdial");
  // Live updates never open her composer.
  await expect(anya.getByLabel("Handover note", { exact: true })).toHaveCount(
    0
  );

  // Kevin leaves the project: he drops off Anya's header without a reload.
  await kevin.goto("/projects");
  await expect(anya.getByTestId("project-presence")).toHaveCount(0, {
    timeout: 20_000,
  });

  await kevin.context().close();
  await anya.context().close();
});
