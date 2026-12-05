/**
 * Task conversations in real time (1.20.0), two people on one task:
 * - Kevin (PM) comments: Anya (Admin), who has the task open, sees it in
 *   Activity without a refresh;
 * - Kevin @mentions Anya: her bell count, pop-up, sidebar Inbox count and
 *   Inbox → Needs my input (open in her second tab) all follow at once;
 * - Kevin asks Anya for input: the request shows on her task and in Needs
 *   my input; she answers on the task and Kevin sees the answer and his bell;
 * - Anya replies to Kevin's comment: it shows on Kevin's task;
 * - Anya's tab goes offline, Kevin comments, she comes back: it catches up;
 * - Anya has Animations off: new items appear without motion.
 *
 * Point B at a second app process on the same database to test across
 * workers: E2E_BASE_URL_B=http://host:3022 (defaults to the same server).
 *   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/live-conversations.spec.ts
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!";
const BASE_B = process.env.E2E_BASE_URL_B;
/**
 * "Within about a second", with room for a busy test machine. Counted from
 * when the poster's own screen shows the save, so a slow dev server's save
 * does not count against delivery to the other person.
 */
const LIVE_MS = Number(process.env.E2E_LIVE_MS ?? 2_500);
/** The poster's own save (a dev server can take seconds). */
const SAVED_MS = 20_000;

async function signIn(
  browser: Browser,
  email: string,
  opts: { baseURL?: string; animationsOff?: boolean } = {}
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 1000 },
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
    ...(opts.animationsOff ? { reducedMotion: "reduce" as const } : {}),
  });
  if (opts.animationsOff) {
    // Profile menu → Animations → Off.
    await context.addInitScript(() => {
      try {
        localStorage.setItem("pm-tu:motion", "off");
      } catch {
        /* ignore */
      }
    });
  }
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  return page;
}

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

async function count(locator: Locator, attr?: string) {
  if (!(await locator.count())) return 0;
  const raw = attr ? await locator.first().getAttribute(attr) : await locator.first().textContent();
  return Number(raw ?? "0") || 0;
}

/** A posted comment (not text still being typed in a reply box). */
function posted(drawer: Locator, text: string) {
  return drawer.getByTestId("task-activity").locator("[data-comment]", { hasText: text });
}

async function liveStreamUp(page: Page) {
  await page.waitForFunction(() => document.documentElement.dataset.liveStatus === "sse", null, {
    timeout: 30_000,
  });
}

/** No entrance animation or transition is running on `el`. */
async function expectStill(locator: Locator) {
  const motion = await locator.first().evaluate((el) => {
    const s = getComputedStyle(el);
    const secs = (v: string) => Math.max(...v.split(",").map((x) => parseFloat(x) || 0));
    return { name: s.animationName, anim: secs(s.animationDuration), trans: secs(s.transitionDuration) };
  });
  expect(motion.name === "none" || motion.anim <= 0.001).toBe(true);
  expect(motion.trans).toBeLessThanOrEqual(0.001);
}

test("comments, mentions, requests and answers reach the other person live", async ({ browser }) => {
  test.setTimeout(300_000);
  const stamp = `LC${Date.now().toString().slice(-6)}`;

  // ---- Kevin: a fresh project from a CSV import, then the task.
  const kevin = await signIn(browser, "pm@pm-tu.local");
  const mon = mondayAhead();
  const csv = [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Frame,2,${iso(mon, 7)},${iso(mon, 11)},0,1`,
  ].join("\n");
  await kevin.goto("/projects/new");
  await kevin.getByRole("button", { name: "Import schedule" }).click();
  const wizard = kevin.getByTestId("msp-import-wizard");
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
  await expect(kevin).toHaveURL(/\/projects\/.+\/schedule/, { timeout: 60_000 });
  const projectId = new URL(kevin.url()).pathname.split("/")[2]!;
  await kevin.goto(`/projects/${projectId}/tasks`);
  const href = await kevin.getByRole("link", { name: `${stamp} Survey` }).first().getAttribute("href");
  await kevin.goto(href!);
  const kDrawer = kevin.getByRole("dialog", { name: `${stamp} Survey` });
  await expect(kDrawer.getByTestId("task-comment-form")).toBeVisible({ timeout: 30_000 });

  // ---- Anya (Animations off): the same task in one tab, Needs my input in another.
  const anya = await signIn(browser, "admin@pm-tu.local", { baseURL: BASE_B, animationsOff: true });
  await anya.goto(href!);
  await expect(anya.locator("html")).toHaveAttribute("data-motion", "reduce");
  const aDrawer = anya.getByRole("dialog", { name: `${stamp} Survey` });
  await expect(aDrawer.getByTestId("task-comment-form")).toBeVisible({ timeout: 30_000 });
  const inbox = await anya.context().newPage();
  await inbox.goto("/inbox?tab=needs-input");
  await expect(inbox.locator('[data-testid="inbox-tab-needs-input"]:visible').first()).toHaveAttribute(
    "aria-current",
    "page",
    { timeout: 30_000 }
  );
  await liveStreamUp(kevin);
  await liveStreamUp(anya);

  const bell = anya.getByTestId("notification-badge");
  const sidebar = anya.getByTestId("sidebar-inbox-badge");

  // ---- 1. A plain comment.
  const plain = `${stamp} crane booked for Monday`;
  await kDrawer.getByRole("combobox", { name: "Comment" }).fill(plain);
  await kDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click();
  await expect(posted(kDrawer, plain)).toBeVisible({ timeout: SAVED_MS });
  await expect(posted(aDrawer, plain)).toBeVisible({ timeout: LIVE_MS });
  await expectStill(posted(aDrawer, plain));

  // ---- 2. Kevin @mentions Anya.
  const bell0 = await count(bell);
  const side0 = await count(sidebar, "data-count");
  const mention = `${stamp} can you confirm the pour`;
  const box = kDrawer.getByRole("combobox", { name: "Comment" });
  await box.click();
  await box.pressSequentially(`${mention} @Any`);
  await kevin.getByTestId("mention-option").filter({ hasText: "Anya Admin" }).first().click();
  await box.pressSequentially(" please");
  await kDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click();
  await expect(posted(kDrawer, mention)).toBeVisible({ timeout: SAVED_MS });

  await expect(posted(aDrawer, mention)).toBeVisible({ timeout: LIVE_MS });
  await expect.poll(() => count(bell), { timeout: LIVE_MS }).toBeGreaterThan(bell0);
  // The pop-up shows in whichever of her open tabs fetched first.
  const toasts = [anya, inbox].map((p) => p.getByTestId("notification-toast").filter({ hasText: mention }));
  await expect.poll(async () => (await toasts[0]!.count()) + (await toasts[1]!.count()), { timeout: LIVE_MS }).toBeGreaterThan(0);
  await expectStill((await toasts[0]!.count()) ? toasts[0]! : toasts[1]!);
  await expect.poll(() => count(sidebar, "data-count"), { timeout: LIVE_MS }).toBeGreaterThan(side0);
  const mentionItem = inbox.getByTestId("needs-input-item").filter({ hasText: mention });
  await expect(mentionItem).toBeVisible({ timeout: LIVE_MS });
  await expect(mentionItem).toHaveAttribute("data-kind", "mention");
  await expectStill(mentionItem);

  // ---- 3. Kevin asks Anya for input.
  const side1 = await count(sidebar, "data-count");
  const question = `${stamp} which mix for the slab?`;
  await kDrawer.getByTestId("request-input-open").click();
  const form = kDrawer.getByTestId("request-input-form");
  const to = form.getByTestId("request-to");
  await expect(to.locator("option", { hasText: "Anya Admin" })).toHaveCount(1, { timeout: 20_000 });
  await to.selectOption((await to.locator("option", { hasText: "Anya Admin" }).getAttribute("value"))!);
  await form.getByTestId("request-question").fill(question);
  await form.getByTestId("request-send").click();
  const kRequest = kDrawer.getByTestId("input-request").filter({ hasText: question });
  await expect(kRequest).toBeVisible({ timeout: SAVED_MS });

  const aRequest = aDrawer.getByTestId("input-request").filter({ hasText: question });
  await expect(aRequest).toBeVisible({ timeout: LIVE_MS });
  await expect(aRequest).toHaveAttribute("data-status", "open");
  const requestItem = inbox.getByTestId("needs-input-item").filter({ hasText: question });
  await expect(requestItem).toBeVisible({ timeout: LIVE_MS });
  await expect(requestItem).toHaveAttribute("data-kind", "request");
  await expect.poll(() => count(sidebar, "data-count"), { timeout: LIVE_MS }).toBeGreaterThan(side1);

  // ---- 4. Anya answers on her task: Kevin's task and bell follow; her list drops it.
  const kBell0 = await count(kevin.getByTestId("notification-badge"));
  const answer = `${stamp} 32 MPa`;
  await aRequest.getByRole("button", { name: "Answer", exact: true }).click();
  await aRequest.getByRole("textbox", { name: "Answer" }).fill(answer);
  await aRequest.getByRole("button", { name: "Send answer" }).click();
  await expect(aRequest).toHaveAttribute("data-status", "answered", { timeout: SAVED_MS });
  await expect(kRequest).toHaveAttribute("data-status", "answered", { timeout: LIVE_MS });
  await expect(kRequest.getByTestId("request-answer")).toContainText(answer);
  await expect
    .poll(() => count(kevin.getByTestId("notification-badge")), { timeout: LIVE_MS })
    .toBeGreaterThan(kBell0);
  await expect(requestItem).toHaveCount(0, { timeout: LIVE_MS });

  // ---- 5. Anya replies to Kevin's mention: it shows on Kevin's task.
  const reply = `${stamp} confirmed for 7am`;
  await aDrawer.locator("[data-comment]", { hasText: mention }).first().getByRole("button", { name: "Reply" }).click();
  const replyForm = aDrawer.getByTestId("task-reply-form");
  await replyForm.getByRole("combobox", { name: "Reply" }).fill(reply);
  await replyForm.getByRole("button", { name: "Post reply" }).click();
  await expect(posted(aDrawer, reply)).toBeVisible({ timeout: SAVED_MS });
  await expect(posted(kDrawer, reply)).toBeVisible({ timeout: LIVE_MS });

  // ---- 6. Anya drops offline; Kevin comments; she catches up when back.
  await anya.context().setOffline(true);
  await anya.waitForFunction(() => document.documentElement.dataset.liveStatus !== "sse", null, {
    timeout: 15_000,
  });
  const missed = `${stamp} posted while you were offline`;
  await kDrawer.getByRole("combobox", { name: "Comment" }).fill(missed);
  await kDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click();
  await expect(posted(kDrawer, missed)).toBeVisible({ timeout: SAVED_MS });
  await anya.waitForTimeout(500);
  await expect(posted(aDrawer, missed)).toHaveCount(0);
  await anya.context().setOffline(false);
  await expect(posted(aDrawer, missed)).toBeVisible({ timeout: 15_000 });

  await kevin.context().close();
  await anya.context().close();
});
