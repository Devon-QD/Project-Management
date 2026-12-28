/**
 * Needs my input (1.12.0), across two people:
 * - A (Project Manager) flags a blocker on a task for B (Admin): the drawer
 *   shows the open request, "Waiting on B" and a Blocked status pulse;
 * - B sees the sidebar Inbox count and the item in Inbox → Needs my input,
 *   marked as a blocker, and answers it with Quick reply;
 * - A reopens the task and reads B's answer on the request.
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/needs-input.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

const A = { email: process.env.E2E_EMAIL ?? "pm@pm-tu.local", name: "Kevin Ramdial" };
const B = { email: process.env.E2E_EMAIL_B ?? "admin@pm-tu.local", name: "Anya Admin" };
const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Next Monday at least a week out, so every date is in the future. */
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

function programme(stamp: string) {
  const mon = mondayAhead();
  return [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Frame,2,${iso(mon, 7)},${iso(mon, 11)},0,1`,
  ].join("\n");
}

test("A flags a blocker on B; B answers from Needs my input; A reads the answer", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = `NI${Date.now().toString().slice(-6)}`;
  const question = `${stamp} Which concrete mix do we use for the slab?`;
  const answer = `${stamp} 32 MPa, as agreed with the engineer`;

  // ---- A: a fresh project from a CSV import, then the task drawer.
  const ctxA = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const a = await ctxA.newPage();
  await login(a, A.email);
  await a.goto("/projects/new");
  await a.getByRole("button", { name: "Import schedule" }).click();
  const wizard = a.getByTestId("msp-import-wizard");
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
  await expect(a).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(a.url()).pathname.split("/")[2]!;

  await a.goto(`/projects/${projectId}/tasks`);
  const href = await a.getByRole("link", { name: `${stamp} Survey` }).first().getAttribute("href");
  await a.goto(href!);
  const drawer = a.getByRole("dialog", { name: `${stamp} Survey` });
  await expect(drawer.getByTestId("task-comment-form")).toBeVisible({ timeout: 30_000 });

  // ---- A: Request input → B, blocking.
  await drawer.getByTestId("request-input-open").click();
  const form = drawer.getByTestId("request-input-form");
  await expect(form).toBeVisible();
  const to = form.getByTestId("request-to");
  await expect(to.locator("option", { hasText: B.name })).toHaveCount(1, { timeout: 20_000 });
  // You cannot ask yourself.
  await expect(to.locator("option", { hasText: A.name })).toHaveCount(0);
  await to.selectOption((await to.locator("option", { hasText: B.name }).getAttribute("value"))!);
  await form.getByTestId("request-question").fill(question);
  await expect(form.getByTestId("request-deadline")).not.toHaveValue("");
  await form.getByTestId("request-blocking").click();
  await expect(form.getByTestId("request-blocking")).toHaveAttribute("aria-checked", "true");
  await expect(form.getByTestId("request-send")).toHaveText("Flag blocker");
  await form.getByTestId("request-send").click();
  await expect(form).toBeHidden({ timeout: 20_000 });

  const row = drawer.getByTestId("input-request").filter({ hasText: question });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toHaveAttribute("data-status", "open");
  await expect(row).toHaveAttribute("data-blocking", "");
  await expect(drawer.getByTestId("open-requests-pill")).toContainText(`Waiting on ${B.name}`);
  // A blocker posts a Blocked status pulse.
  await expect(drawer.getByTestId("task-pulse-pill").first()).toHaveAttribute("data-pulse", "blocked");
  await expect(
    drawer.getByTestId("task-activity").locator('li[data-kind="pulse"]', { hasText: `Waiting on ${B.name}` })
  ).toBeVisible();

  // ---- B: sidebar count, then the item in Needs my input.
  const ctxB = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const b = await ctxB.newPage();
  await login(b, B.email);
  await b.goto("/my-work");
  const badge = b.getByTestId("sidebar-inbox-badge");
  await expect(badge).toBeVisible({ timeout: 30_000 });
  expect(Number((await badge.getAttribute("data-count")) ?? "0")).toBeGreaterThan(0);

  // The badge is on Home, which lists what waits on you; its tab has the rest.
  await b.locator("a", { has: badge }).click();
  await expect(b).toHaveURL(/\/$/, { timeout: 30_000 });
  await expect(b.getByTestId("needs-input-item").filter({ hasText: question })).toBeVisible({ timeout: 30_000 });
  await b.getByTestId("inbox-tab-needs-input").click();
  await expect(b).toHaveURL(/\/inbox\?tab=needs-input/, { timeout: 30_000 });
  await expect(b.getByTestId("inbox-tab-needs-input")).toHaveAttribute("aria-current", "page");
  const item = b.getByTestId("needs-input-item").filter({ hasText: question });
  await expect(item).toBeVisible({ timeout: 30_000 });
  await expect(item).toHaveAttribute("data-kind", "request");
  await expect(item).toHaveAttribute("data-blocking", "");
  await expect(item).toContainText(`${A.name} is blocked until you answer`);
  await expect(item).toContainText(`${stamp} Survey`);

  await item.getByTestId("needs-input-reply").click();
  const replyForm = item.getByTestId("needs-input-reply-form");
  await replyForm.getByRole("textbox", { name: "Quick reply" }).fill(answer);
  await replyForm.getByTestId("needs-input-send").click();
  await expect(item).toBeHidden({ timeout: 20_000 });

  // ---- A: the answer is on the task (and A was told).
  await a.goto(href!);
  const answered = a
    .getByRole("dialog", { name: `${stamp} Survey` })
    .getByTestId("input-request")
    .filter({ hasText: question });
  await expect(answered).toHaveAttribute("data-status", "answered", { timeout: 30_000 });
  await expect(answered.getByTestId("request-answer")).toContainText(answer);
  await expect(a.getByRole("dialog", { name: `${stamp} Survey` }).getByTestId("open-requests-pill")).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
});
