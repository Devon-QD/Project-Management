/**
 * @mentions end-to-end: Kevin (PM) mentions Sara (Site) in a task comment and
 * an RFI; Sara gets a toast + bell badge, opens the deep link, the item is
 * highlighted and the notification is marked read.
 *   BASE=http://127.0.0.1:3000 SHOTS=/path/to/media node scripts/qa-mentions.mjs
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const base = process.env.BASE ?? "http://127.0.0.1:3000";
const shots = process.env.SHOTS ?? "/tmp/qa-mentions";
const DEMO = "00000000-0000-4000-8000-000000000501";
const SARA = "00000000-0000-4000-8000-000000000103";
mkdirSync(shots, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(browser, email) {
  const ctx = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    timezoneId: "America/Port_of_Spain",
  });
  const page = await ctx.newPage();
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page
    .getByRole("heading", { name: "Portfolio" })
    .waitFor({ timeout: 30000 });
  return { ctx, page };
}

async function unreadOf(page) {
  const res = await page.request.get(`${base}/api/notifications?limit=50`);
  return res.json();
}

const browser = await chromium.launch();
try {
  const kevin = await login(browser, "pm@pm-tu.local");
  const sara = await login(browser, "site@pm-tu.local");
  // Sara starts on the portfolio; her poller has already seen her backlog.
  await sara.page.waitForTimeout(1500);
  const before = await unreadOf(sara.page);

  // --- Kevin: task comment with @mention -------------------------------
  const k = kevin.page;
  await k.goto(`${base}/projects/${DEMO}/tasks`, {
    waitUntil: "domcontentloaded",
  });
  const firstTask = k.locator("table tbody a").first();
  const taskTitle = (await firstTask.textContent())?.trim();
  await firstTask.click();
  const comment = k.getByRole("combobox", { name: "Comment" });
  await comment.waitFor({ timeout: 20000 });
  await comment.click();
  await comment.pressSequentially("Can you check the rebar spacing @", {
    delay: 25,
  });
  const listbox = k.getByRole("listbox", { name: "Mention a person" });
  await listbox.waitFor({ state: "visible", timeout: 5000 });
  const options = listbox.getByRole("option");
  const all = await options.count();
  await k.keyboard.press("ArrowDown");
  await k.waitForTimeout(200);
  const drawer = k.locator("div.fixed.inset-y-0.right-0").first();
  await drawer.screenshot({ path: join(shots, "mentions-dropdown.png") });
  check(
    "arrow keys move the active option",
    (await options.nth(1).getAttribute("aria-selected")) === "true"
  );
  await k.keyboard.type("sa", { delay: 25 });
  await k.waitForTimeout(150);
  const names = await options.allTextContents();
  check("dropdown lists all active users on bare @", all >= 3, `${all}`);
  check(
    "dropdown filters to matching users",
    names.length > 0 && names.every((n) => /sa/i.test(n)),
    names.join(" | ")
  );
  check(
    "first option is selected (aria-selected)",
    (await options.first().getAttribute("aria-selected")) === "true"
  );
  check(
    "combobox aria-expanded + activedescendant",
    (await comment.getAttribute("aria-expanded")) === "true" &&
      Boolean(await comment.getAttribute("aria-activedescendant"))
  );
  await k.keyboard.press("Escape");
  check("Esc closes the dropdown", !(await listbox.isVisible()));
  await k.keyboard.press("Backspace");
  await k.keyboard.type("a");
  await listbox.waitFor({ state: "visible" });
  // Pick Sara via keyboard: move to her option, Enter.
  const saraIdx = (await options.allTextContents()).findIndex((t) =>
    t.includes("Sara")
  );
  for (let i = 0; i < saraIdx; i++) await k.keyboard.press("ArrowDown");
  await k.keyboard.press("Enter");
  await k.keyboard.type("before Friday's pour.");
  const hidden = await k.locator("input[type=hidden][name=body]").inputValue();
  check(
    "hidden field carries stable token",
    hidden.includes(`@[Sara Site](${SARA})`),
    hidden
  );
  await k.keyboard.press("Control+Enter");
  const posted = k.locator("li[id^=comment-]").last();
  await posted.locator(".mention-chip").first().waitFor({ timeout: 10000 });
  check(
    "posted comment renders chip",
    (await posted.locator(".mention-chip").first().textContent()) ===
      "@Sara Site"
  );

  // Self-mention must not notify Kevin.
  const kevinFeed = await unreadOf(k);

  // --- Sara: toast + badge --------------------------------------------
  const s = sara.page;
  const toast = s
    .locator("[data-sonner-toast]")
    .filter({ hasText: "mentioned you" })
    .first();
  await toast.waitFor({ state: "visible", timeout: 25000 });
  const toastText = await toast.textContent();
  check(
    "Sara gets a toast",
    /Kevin Ramdial mentioned you in a comment on task/.test(toastText ?? ""),
    toastText ?? ""
  );
  const badge = s.getByTestId("notification-badge");
  await badge.waitFor({ timeout: 5000 });
  const after = await unreadOf(s);
  check(
    "unread count increased",
    after.unread === before.unread + 1,
    `${before.unread} → ${after.unread}`
  );
  check(
    "feed item has deep link + snippet token",
    after.items[0]?.kind === "mention" &&
      /highlight=comment-/.test(after.items[0]?.href ?? "") &&
      after.items[0]?.body.includes(SARA),
    after.items[0]?.href
  );
  await s.getByRole("button", { name: /Notifications/ }).click();
  await s.getByRole("dialog", { name: "Notifications" }).waitFor();
  await s.waitForTimeout(300);
  await s.screenshot({ path: join(shots, "mentions-alert.png") });

  // Open from the panel → deep link opens drawer + highlights the comment.
  await s
    .getByRole("dialog", { name: "Notifications" })
    .getByRole("button", { name: /mentioned you/ })
    .first()
    .click();
  await s.waitForURL(/highlight=comment-/, { timeout: 20000 });
  const target = s.locator(".mention-highlight");
  await target.waitFor({ timeout: 15000 });
  check(
    "deep link highlights the exact comment",
    ((await target.getAttribute("id")) ?? "").startsWith("comment-")
  );
  check(
    "Sara sees her own chip styled as self",
    (await target.locator(".mention-chip[data-self]").count()) === 1
  );
  await s.screenshot({ path: join(shots, "mentions-deeplink.png") });
  const afterOpen = await unreadOf(s);
  check(
    "opening marks it read",
    afterOpen.unread === after.unread - 1,
    `${after.unread} → ${afterOpen.unread}`
  );

  // --- Kevin: RFI question with mention --------------------------------
  await k.goto(`${base}/projects/${DEMO}/control?tab=rfis`, {
    waitUntil: "domcontentloaded",
  });
  await k.getByPlaceholder("Subject").fill(`Mention QA ${Date.now()}`);
  const q = k.getByRole("combobox", { name: "Question" });
  await q.click();
  await q.pressSequentially("Confirm embed depth with @Sara", { delay: 20 });
  await k.getByRole("option", { name: /Sara Site/ }).click();
  await k.getByRole("button", { name: "Create RFI" }).click();
  await k
    .locator("li[id^=rfi-] .mention-chip")
    .first()
    .waitFor({ timeout: 10000 });
  check("RFI renders chip", true);
  const rfiFeed = await unreadOf(s);
  check(
    "RFI mention notifies Sara with RFI deep link",
    rfiFeed.items[0]?.title.includes("mentioned you in RFI") &&
      /tab=rfis&highlight=rfi-/.test(rfiFeed.items[0]?.href ?? ""),
    rfiFeed.items[0]?.title
  );
  check(
    "author is never notified of own post",
    !kevinFeed.items.some(
      (n) =>
        n.kind === "mention" &&
        n.created_at > new Date(Date.now() - 120000).toISOString() &&
        n.actor?.id === "00000000-0000-4000-8000-000000000102"
    )
  );

  // --- Kevin: daily log summary + task description ---------------------
  await k.goto(`${base}/projects/${DEMO}/field/daily-logs`, {
    waitUntil: "domcontentloaded",
  });
  const summary = k.getByRole("combobox", { name: "Summary" });
  await summary.click();
  await summary.pressSequentially("Slab poured, @sar", { delay: 20 });
  await k.keyboard.press("Tab");
  await k.keyboard.type("please log cube tests.");
  await k.getByRole("button", { name: "Save daily log" }).click();
  await k
    .locator("li[id^=log-] .mention-chip")
    .first()
    .waitFor({ timeout: 10000 });
  const logFeed = await unreadOf(s);
  check(
    "daily log mention (Tab to select) notifies Sara",
    /daily log/.test(logFeed.items[0]?.title ?? "") &&
      /field\/daily-logs\?highlight=log-/.test(logFeed.items[0]?.href ?? ""),
    logFeed.items[0]?.title
  );

  await k.goto(`${base}/projects/${DEMO}/tasks`, {
    waitUntil: "domcontentloaded",
  });
  await k.locator("table tbody a").first().click();
  await k.getByRole("button", { name: "Edit", exact: true }).click();
  const desc = k.getByRole("combobox", { name: "Task description" });
  await desc.click();
  await k.keyboard.press("End");
  await desc.pressSequentially(" Owner: @Sara", { delay: 20 });
  await k.keyboard.press("Enter");
  await k.getByRole("button", { name: "Save", exact: true }).click();
  await k
    .locator("#task-description .mention-chip")
    .first()
    .waitFor({ timeout: 10000 });
  const descFeed = await unreadOf(s);
  const descCount = descFeed.items.filter((n) =>
    /highlight=task-description/.test(n.href ?? "")
  ).length;
  check(
    "task description mention notifies once",
    descFeed.items[0]?.title.includes(`mentioned you in task “${taskTitle}”`),
    descFeed.items[0]?.title
  );
  // Re-saving the same description must not re-notify.
  await k.getByRole("button", { name: "Edit", exact: true }).click();
  const desc2 = k.getByRole("combobox", { name: "Task description" });
  await desc2.click();
  await k.keyboard.press("End");
  await k.keyboard.type(" (updated)");
  await k.getByRole("button", { name: "Save", exact: true }).click();
  await k.getByText("(updated)").first().waitFor({ timeout: 10000 });
  const descFeed2 = await unreadOf(s);
  check(
    "editing keeps existing mentions without re-alerting",
    descFeed2.items.filter((n) =>
      /highlight=task-description/.test(n.href ?? "")
    ).length === descCount
  );

  // --- Mark all read ---------------------------------------------------
  await s.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await s.getByRole("button", { name: /Notifications/ }).click();
  await s.getByRole("button", { name: "Mark all read" }).click();
  await s.waitForTimeout(500);
  check("mark all read clears badge", (await unreadOf(s)).unread === 0);
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${results.length - failed.length}/${results.length} checks passed`
);
process.exit(failed.length ? 1 : 0);
