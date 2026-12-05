/**
 * How long a task conversation takes to reach the other person's screen.
 *
 * Kevin (PM) signs in on A_URL, Anya (Admin) on B_URL. Point them at two
 * different app processes that share one Postgres (or one cluster port) to
 * measure across workers. Anya keeps the task open in one tab and Inbox →
 * Needs my input in a second tab of the same browser (one shared live stream).
 *
 * For each step the clock starts when the poster clicks Post / Send and stops
 * when the change is on the other person's screen: the task's Activity list,
 * the bell count, the pop-up, the sidebar Inbox count and the Needs my input
 * list. "-" means it did not show within the wait.
 *
 *   docker run --rm --network host -u "$(id -u):$(id -g)" -e HOME=/tmp \
 *     -e A_URL=http://127.0.0.1:3021 -e B_URL=http://127.0.0.1:3022 \
 *     -v "$PWD":/work:ro -w /work mcr.microsoft.com/playwright:v1.65.1-noble \
 *     node scripts/measure-conversation-latency.mjs
 *
 * ROUNDS=n repeats steps 1-5; WAIT_MS caps each wait (default 130 s, longer
 * than the old two-minute Inbox poll).
 */
import { chromium } from "@playwright/test";

const A_URL = process.env.A_URL ?? "http://127.0.0.1:3021";
const B_URL = process.env.B_URL ?? A_URL;
const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!";
const WAIT_MS = Number(process.env.WAIT_MS ?? 130_000);
const ROUNDS = Number(process.env.ROUNDS ?? 1);

function mondayAhead() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}
function iso(d, add = 0) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + add);
  return x.toISOString().slice(0, 10);
}

async function signIn(browser, baseURL, email) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1500, height: 1000 },
    reducedMotion: "reduce",
  });
  // A dev server compiles each page on first visit.
  context.setDefaultNavigationTimeout(180_000);
  context.setDefaultTimeout(90_000);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  return { context, page };
}

/** Resolves to ms since t0 when `fn` is true on `page`, or null after WAIT_MS. */
function watch(page, t0, fn, arg) {
  return page
    .waitForFunction(fn, arg, { polling: 50, timeout: WAIT_MS })
    .then(() => Date.now() - t0.at)
    .catch(() => null);
}

function bellCount(page) {
  return page.evaluate(
    () => Number(document.querySelector('[data-testid="notification-badge"]')?.textContent ?? "0") || 0
  );
}
function sidebarCount(page) {
  return page.evaluate(
    () => Number(document.querySelector('[data-testid="sidebar-inbox-badge"]')?.getAttribute("data-count") ?? "0") || 0
  );
}

const watchers = {
  // Posted comments and requests only (not text still in a reply box).
  drawer: (page, t0, text) =>
    watch(page, t0, ([t]) => {
      const sel =
        '[data-testid="task-activity"] [data-comment], [data-testid="task-activity"] [data-testid="input-request"]';
      for (const el of document.querySelectorAll(sel)) {
        if ((el.textContent ?? "").includes(t)) return true;
      }
      return false;
    }, [text]),
  bell: (page, t0, before) =>
    watch(page, t0, ([b]) => {
      const n = Number(document.querySelector('[data-testid="notification-badge"]')?.textContent ?? "0") || 0;
      return n > b;
    }, [before]),
  toast: (page, t0, text) =>
    watch(page, t0, ([t]) => {
      for (const el of document.querySelectorAll('[data-testid="notification-toast"], [data-sonner-toast]')) {
        if ((el.textContent ?? "").includes(t)) return true;
      }
      return false;
    }, [text]),
  sidebar: (page, t0, before) =>
    watch(page, t0, ([b]) => {
      const n = Number(document.querySelector('[data-testid="sidebar-inbox-badge"]')?.getAttribute("data-count") ?? "0") || 0;
      return n > b;
    }, [before]),
  needs: (page, t0, text) =>
    watch(page, t0, ([t]) => {
      for (const el of document.querySelectorAll('[data-testid="needs-input-item"]')) {
        if ((el.textContent ?? "").includes(t)) return true;
      }
      return false;
    }, [text]),
  answered: (page, t0, text) =>
    watch(page, t0, ([t]) => {
      for (const el of document.querySelectorAll('[data-testid="request-answer"]')) {
        if ((el.textContent ?? "").includes(t)) return true;
      }
      return false;
    }, [text]),
};

async function mentionAnya(page, textarea, before, after) {
  await textarea.click();
  await textarea.pressSequentially(`${before} @Any`);
  await page.getByTestId("mention-option").filter({ hasText: "Anya Admin" }).first().click();
  await textarea.pressSequentially(` ${after}`);
}

function fmt(ms) {
  return ms === null ? "-" : `${ms}`;
}

async function main() {
  const browser = await chromium.launch();
  const stamp = `RT${Date.now().toString().slice(-6)}`;
  const kevin = await signIn(browser, A_URL, "pm@pm-tu.local");
  const k = kevin.page;

  const mon = mondayAhead();
  const csv = [
    "ID,Name,WBS,Start,Finish,%,Predecessors",
    `1,${stamp} Survey,1,${iso(mon)},${iso(mon, 4)},0,`,
    `2,${stamp} Frame,2,${iso(mon, 7)},${iso(mon, 11)},0,1`,
  ].join("\n");
  await k.goto("/projects/new");
  await k.getByRole("button", { name: "Import schedule" }).click();
  const wizard = k.getByTestId("msp-import-wizard");
  await wizard.locator('input[type="file"]').setInputFiles({
    name: `${stamp}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await wizard.getByRole("button", { name: "Next" }).click({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await k.waitForURL(/\/projects\/.+\/schedule/, { timeout: 90_000 });
  const projectId = new URL(k.url()).pathname.split("/")[2];
  await k.goto(`/projects/${projectId}/tasks`);
  const href = await k.getByRole("link", { name: `${stamp} Survey` }).first().getAttribute("href", { timeout: 30_000 });
  await k.goto(href);
  const kDrawer = k.getByRole("dialog", { name: `${stamp} Survey` });
  await kDrawer.getByTestId("task-comment-form").waitFor({ timeout: 60_000 });

  const anya = await signIn(browser, B_URL, "admin@pm-tu.local");
  const b1 = anya.page;
  await b1.goto(href);
  const bDrawer = b1.getByRole("dialog", { name: `${stamp} Survey` });
  await bDrawer.getByTestId("task-comment-form").waitFor({ timeout: 60_000 });
  const b2 = await anya.context.newPage();
  await b2.goto("/inbox?tab=needs-input");
  await b2.locator('[data-testid="inbox-tab-needs-input"]:visible').first().waitFor({ timeout: 60_000 });
  // Let both live streams connect.
  await Promise.all(
    [k, b1, b2].map((p) =>
      p.waitForFunction(() => document.documentElement.dataset.liveStatus === "sse", null, { timeout: 30_000 }).catch(() => null)
    )
  );
  await k.waitForTimeout(1500);
  console.log(
    `live status: kevin=${await k.evaluate(() => document.documentElement.dataset.liveStatus)} ` +
      `anya=${await b1.evaluate(() => document.documentElement.dataset.liveStatus)}/${await b2.evaluate(() => document.documentElement.dataset.liveStatus)} ` +
      `visibility=${await b2.evaluate(() => document.visibilityState)}`
  );

  const rows = [];
  for (let round = 1; round <= ROUNDS; round++) {
    const tag = `${stamp}r${round}`;

    // 1. Plain comment, Kevin → Anya's open task.
    {
      const text = `${tag} plain comment`;
      await kDrawer.getByRole("combobox", { name: "Comment" }).fill(text);
      const t0 = { at: 0 };
      const waits = [watchers.drawer(b1, t0, text), watchers.drawer(k, t0, text)];
      t0.at = Date.now();
      await kDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click();
      const [drawer, self] = await Promise.all(waits);
      rows.push({ step: "comment", self, drawer });
    }

    // 2. Comment that @mentions Anya.
    {
      const text = `${tag} mention`;
      const ta = kDrawer.getByRole("combobox", { name: "Comment" });
      await mentionAnya(k, ta, text, "please check");
      const bell0 = await bellCount(b1);
      const side0 = await sidebarCount(b1);
      const t0 = { at: 0 };
      const waits = [
        watchers.drawer(k, t0, text),
        watchers.drawer(b1, t0, text),
        watchers.bell(b1, t0, bell0),
        Promise.race([watchers.toast(b1, t0, tag), watchers.toast(b2, t0, tag)]),
        watchers.sidebar(b1, t0, side0),
        watchers.needs(b2, t0, text),
      ];
      t0.at = Date.now();
      await kDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click();
      const [self, drawer, bell, toast, sidebar, needs] = await Promise.all(waits);
      rows.push({ step: "mention", self, drawer, bell, toast, sidebar, needs });
    }

    // 3. Anya replies to Kevin's mention: Kevin's open task.
    {
      const text = `${tag} reply from Anya`;
      const block = bDrawer.locator("[data-comment]", { hasText: `${tag} mention` }).first();
      await block.getByRole("button", { name: "Reply" }).click();
      const form = bDrawer.getByTestId("task-reply-form");
      await form.getByRole("combobox", { name: "Reply" }).fill(text);
      // A reply in the task panel notifies nobody (only Inbox quick reply
      // does), so only Kevin's open task is timed.
      const t0 = { at: 0 };
      const waits = [watchers.drawer(b1, t0, text), watchers.drawer(k, t0, text)];
      t0.at = Date.now();
      await form.getByRole("button", { name: "Post reply" }).click();
      const [self, drawer] = await Promise.all(waits);
      rows.push({ step: "reply", self, drawer });
    }

    // 4. Kevin asks Anya for input.
    const question = `${tag} which mix for the slab?`;
    {
      await kDrawer.getByTestId("request-input-open").click();
      const form = kDrawer.getByTestId("request-input-form");
      const to = form.getByTestId("request-to");
      await to.locator("option", { hasText: "Anya Admin" }).first().waitFor({ state: "attached", timeout: 20_000 });
      await to.selectOption((await to.locator("option", { hasText: "Anya Admin" }).first().getAttribute("value")));
      await form.getByTestId("request-question").fill(question);
      const bell0 = await bellCount(b1);
      const side0 = await sidebarCount(b1);
      const t0 = { at: 0 };
      const waits = [
        watchers.drawer(k, t0, question),
        watchers.drawer(b1, t0, question),
        watchers.bell(b1, t0, bell0),
        Promise.race([watchers.toast(b1, t0, question), watchers.toast(b2, t0, question)]),
        watchers.sidebar(b1, t0, side0),
        watchers.needs(b2, t0, question),
      ];
      t0.at = Date.now();
      await form.getByTestId("request-send").click();
      const [self, drawer, bell, toast, sidebar, needs] = await Promise.all(waits);
      rows.push({ step: "request", self, drawer, bell, toast, sidebar, needs });
    }

    // 5. Anya answers on her open task: Kevin's task and bell.
    {
      const answer = `${tag} 32 MPa`;
      const row = bDrawer.getByTestId("input-request").filter({ hasText: question });
      await row.getByRole("button", { name: "Answer", exact: true }).click();
      const form = row.getByTestId("request-answer-form");
      await form.getByRole("textbox", { name: "Answer" }).fill(answer);
      const bell0 = await bellCount(k);
      const t0 = { at: 0 };
      const waits = [watchers.answered(b1, t0, answer), watchers.answered(k, t0, answer), watchers.bell(k, t0, bell0)];
      t0.at = Date.now();
      await form.getByRole("button", { name: "Send answer" }).click();
      const [self, drawer, bell] = await Promise.all(waits);
      rows.push({ step: "answer", self, drawer, bell });
    }
  }

  // 6. Both post at the same moment: each should see the other's comment.
  {
    const tag = `${stamp}both`;
    const kText = `${tag} from Kevin`;
    const bText = `${tag} from Anya`;
    await kDrawer.getByRole("combobox", { name: "Comment" }).fill(kText);
    await bDrawer.getByRole("combobox", { name: "Comment" }).fill(bText);
    const t0 = { at: 0 };
    const waits = [watchers.drawer(b1, t0, kText), watchers.drawer(k, t0, bText)];
    t0.at = Date.now();
    await Promise.all([
      kDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click(),
      bDrawer.getByTestId("task-comment-form").getByRole("button", { name: "Post" }).click(),
    ]);
    const [anyaSeesKevin, kevinSeesAnya] = await Promise.all(waits);
    rows.push({ step: "both→A", drawer: anyaSeesKevin });
    rows.push({ step: "both→K", drawer: kevinSeesAnya });
  }

  console.log("\nms from Post/Send to the other person's screen (self = poster's own screen)");
  console.log("step      self  drawer  bell   toast  sidebar needs");
  for (const r of rows) {
    console.log(
      [
        r.step.padEnd(9),
        fmt(r.self ?? null).padStart(5),
        fmt(r.drawer ?? null).padStart(7),
        (r.bell === undefined ? "" : fmt(r.bell)).padStart(6),
        (r.toast === undefined ? "" : fmt(r.toast)).padStart(6),
        (r.sidebar === undefined ? "" : fmt(r.sidebar)).padStart(7),
        (r.needs === undefined ? "" : fmt(r.needs)).padStart(6),
      ].join(" ")
    );
  }
  console.log(JSON.stringify({ stamp, A_URL, B_URL, rows }));
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
