/**
 * Meeting notes and previews (1.14.0):
 * - open the notes pane beside Tasks, start a note, write an action item;
 * - tick it and Convert to task: the line gets a task chip, the task shows
 *   in Tasks with the person and date from the line and a "From notes"
 *   link back that opens the note;
 * - upload a PDF on Documents and preview it in the pane, served inline
 *   and only framable by this site.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/meeting-notes.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Next Monday at least a week out. */
function mondayAhead(): Date {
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

/** 2026-12-16 → 16/12/2026 (day first, as the app shows dates). */
function dayFirst(isoDate: string) {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

async function newProject(page: Page, stamp: string) {
  const mon = mondayAhead();
  const csv = [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Frame,2,${iso(mon, 7)},${iso(mon, 11)},0,1`,
  ].join("\n");
  await page.goto("/projects/new");
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await expect(page).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  return new URL(page.url()).pathname.split("/")[2]!;
}

test("write a note, convert a line to a task, preview a PDF", async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await login(page);
  const stamp = `MN${Date.now().toString().slice(-6)}`;
  const projectId = await newProject(page, stamp);
  const due = iso(mondayAhead(), 2);

  // Open the notes pane beside Tasks and start a note.
  await page.goto(`/projects/${projectId}/tasks`);
  await page.getByTestId("notes-dock-toggle").click();
  const dock = page.getByTestId("notes-dock");
  await expect(dock).toBeVisible();
  await expect(page.getByTestId("notes-dock-handle")).toBeVisible();
  await dock.getByTestId("notes-new").click();
  const editor = dock.getByTestId("note-editor");
  await expect(editor).toBeVisible({ timeout: 20_000 });
  const noteId = await editor.getAttribute("data-note-id");
  await editor.getByTestId("note-title").fill(`${stamp} Site meeting`);
  const line = `- [ ] ${stamp} Order rebar @Kevin by ${dayFirst(due)}`;
  await editor.getByTestId("note-body").fill(`## Actions\n${line}\n- Weather fine`);
  await expect(editor.getByTestId("note-save-status")).toHaveText(/^Saved/, { timeout: 20_000 });

  // The preview shows the action item with a tick box.
  const item = editor.getByTestId("note-action-item").filter({ hasText: `${stamp} Order rebar` });
  await expect(item).toBeVisible();
  await expect(item.locator(".mention-chip")).toHaveText("@Kevin");
  await item.getByRole("checkbox").check();

  // Convert to task: check what will be made, then make it.
  await editor.getByTestId("note-convert").click();
  const confirm = editor.getByTestId("note-convert-confirm");
  await expect(confirm).toContainText(`${stamp} Order rebar`);
  await expect(confirm).toContainText("Assigned to Kevin Ramdial");
  await confirm.getByTestId("note-convert-confirm-button").click();
  const chip = editor.getByTestId("note-task-chip");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await expect(chip).toContainText(`${stamp} Order rebar`);
  await expect(editor.getByTestId("note-body")).toHaveValue(/\/tasks\?task=[0-9a-f-]{36}\)/);
  await expect(editor.getByTestId("note-save-status")).toHaveText(/^Saved/, { timeout: 20_000 });
  const taskHref = await chip.getAttribute("href");
  expect(taskHref).toMatch(new RegExp(`^/projects/${projectId}/tasks\\?task=`));
  await page.screenshot({ path: "test-results/meeting-notes-1-converted.png" });

  // The task is in Tasks, assigned and dated from the line, linked back.
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: `${stamp} Order rebar` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("img", { name: "Kevin Ramdial" })).toBeVisible();
  const back = row.getByTestId("task-from-note");
  await expect(back).toBeVisible();
  // The remembered pane opens as the page loads and moves the table: let it.
  await expect(page.getByTestId("notes-list-item").first()).toBeVisible({ timeout: 20_000 });
  await back.click();
  await expect(page.getByTestId("notes-dock").getByTestId("note-editor")).toHaveAttribute(
    "data-note-id",
    noteId!
  );
  await expect(page.getByTestId("note-title")).toHaveValue(`${stamp} Site meeting`);

  // The chip opens the task itself.
  await page.getByTestId("note-task-chip").click();
  await expect(page).toHaveURL(new RegExp(`/tasks\\?task=`));
  await expect(page.getByRole("dialog", { name: `${stamp} Order rebar` })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");

  // Documents: upload a PDF and preview it beside the register.
  const maker = await context.newPage();
  await maker.setContent(`<h1>${stamp} Pour plan</h1><p>Level 2 slab, rev B.</p>`);
  const pdf = await maker.pdf({ format: "A4" });
  await maker.close();
  await page.goto(`/projects/${projectId}/documents`);
  await page.getByPlaceholder("Title").fill(`${stamp} Pour plan`);
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: `${stamp}-pour-plan.pdf`,
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await page.getByRole("button", { name: "Upload document" }).click();
  const preview = page.getByRole("button", { name: `Preview ${stamp}-pour-plan.pdf` });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await preview.click();
  const shown = page.getByTestId("file-preview");
  await expect(shown).toBeVisible();
  await expect(shown).toHaveAttribute("data-kind", "pdf");
  const frame = shown.getByTestId("file-preview-frame");
  const src = await frame.getAttribute("src");
  expect(src).toMatch(/^\/api\/files\/[0-9a-f-]+#view=FitH$/);

  // Served inline, framable by this site only.
  const res = await page.request.get(src!.split("#")[0]!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect(res.headers()["content-disposition"]).toMatch(/^inline;/);
  expect(res.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  expect(res.headers()["content-security-policy"]).toBe("frame-ancestors 'self'");
  const download = await page.request.get(`${src!.split("#")[0]}?download=1`);
  expect(download.headers()["content-disposition"]).toMatch(/^attachment;/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/meeting-notes-2-pdf-preview.png" });

  // Someone signed out is sent to sign in, not given the file.
  const signedOut = await browser.newContext();
  const anon = await signedOut.request.get(new URL(src!.split("#")[0]!, page.url()).toString(), {
    maxRedirects: 0,
    failOnStatusCode: false,
  });
  expect([302, 303, 307, 401]).toContain(anon.status());
  expect(anon.headers()["content-type"] ?? "").not.toContain("application/pdf");
  await signedOut.close();
});
