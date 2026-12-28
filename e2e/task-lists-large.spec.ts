/**
 * Big task lists stay quick (1.47.0), on Orion (5,000 tasks) in a copy of
 * the staging data:
 * - the list and each board column draw only the rows near the screen,
 *   and more as you scroll;
 * - Find narrows the list by name or WBS;
 * - New task picks its parent by typing (no menu of every task);
 * - a save in another tab reaches the open list as a small update with the
 *   changed tasks, not the whole project.
 *   E2E_BIG_PROJECT_ID=<id> PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/task-lists-large.spec.ts
 */
import { expect, test, type Page, type Response } from "@playwright/test";

const BIG = process.env.E2E_BIG_PROJECT_ID ?? "780efd8a-c941-4bd6-9c99-fb8435b98a0e";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

test("big lists draw only nearby rows; Find, parent picker and live updates stay light", async ({ browser }) => {
  test.setTimeout(420_000);
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const page = await ctx.newPage();
  await login(page);
  const stamp = `BL${Date.now().toString().slice(-6)}`;

  const t0 = Date.now();
  const res = await page.goto(`/projects/${BIG}/tasks`);
  test.skip(res?.status() === 404, "no big project in this database");
  const rows = page.locator("tbody tr:not([data-virtual-pad])");
  await expect(rows.first()).toBeVisible({ timeout: 120_000 });
  console.log(`list ready in ${Date.now() - t0} ms`);
  const label = await page.getByRole("button", { name: /^All\s*[\d,]+$/ }).first().textContent();
  const all = Number((label ?? "").replace(/\D/g, ""));
  test.skip(!(all > 200), "the project is not big");

  // ---- Only rows near the screen are drawn.
  expect(await rows.count()).toBeLessThan(150);
  await expect(page.locator('tr[data-virtual-pad="bottom"]')).toHaveCount(1);
  await page.mouse.move(750, 700);
  await page.mouse.wheel(0, 25_000);
  await expect(page.locator('tr[data-virtual-pad="top"]')).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => rows.count()).toBeGreaterThan(5);
  expect(await rows.count()).toBeLessThan(150);
  await page.screenshot({ path: "test-results/task-lists-large-1-scrolled.png" });

  // ---- Find: a row from far down the list, by its WBS code.
  const row = rows.nth(5);
  const wbs = (await row.locator("td[data-wbs]").getAttribute("data-wbs")) ?? "";
  const link = row.getByRole("link").first();
  const href = (await link.getAttribute("href")) ?? "";
  const oldTitle = (await link.getAttribute("title")) ?? "";
  const taskId = new URL(href, "http://x").searchParams.get("task")!;
  expect(wbs).not.toBe("");
  expect(oldTitle).not.toBe("");
  await page.mouse.wheel(0, -100_000);
  const find = page.getByRole("searchbox", { name: "Find a task" });
  await find.fill(`${wbs} ${oldTitle}`);
  const found = page.locator(`tbody tr:has(a[href*="task=${taskId}"])`);
  await expect(found).toHaveCount(1, { timeout: 10_000 });
  expect(await rows.count()).toBeLessThan(20);

  // ---- A save in another tab: the list gets the changed tasks only.
  const posts: { url: string; bytes: number }[] = [];
  const refreshes: { url: string; bytes: number }[] = [];
  const onResponse = async (r: Response) => {
    const req = r.request();
    try {
      if (req.method() === "POST" && req.headers()["next-action"]) {
        posts.push({ url: req.url(), bytes: (await r.body()).length });
      } else if (req.method() === "GET" && (req.headers()["rsc"] || /[?&]_rsc=/.test(req.url()))) {
        refreshes.push({ url: req.url(), bytes: (await r.body()).length });
      }
    } catch {
      // Navigated away or body gone.
    }
  };
  page.on("response", onResponse);
  const other = await ctx.newPage();
  await other.goto(`/projects/${BIG}/tasks?task=${taskId}`);
  const drawer = other.getByRole("dialog", { name: oldTitle });
  await expect(drawer).toBeVisible({ timeout: 120_000 });
  const renamed = `${stamp} ${oldTitle}`.slice(0, 190);
  await drawer.getByRole("button", { name: oldTitle, exact: true }).first().click();
  await drawer.getByRole("textbox", { name: "Task title" }).fill(renamed);
  await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(other.getByRole("dialog", { name: renamed })).toBeVisible({ timeout: 20_000 });
  await expect(found.getByRole("link").first()).toContainText(stamp, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  page.off("response", onResponse);
  console.log(`after the save: actions ${JSON.stringify(posts)}, page refreshes ${JSON.stringify(refreshes)}`);
  expect(posts.length).toBeGreaterThan(0);
  // The whole project would be several MB.
  expect(Math.max(...posts.map((p) => p.bytes))).toBeLessThan(1_000_000);
  // A refresh for other reasons (a notification) is allowed, but not a big one per save.
  expect(refreshes.filter((r) => r.bytes > 1_000_000).length).toBeLessThanOrEqual(1);
  await other.close();

  // ---- New task: the parent is picked by typing.
  await find.fill("");
  await page.getByRole("button", { name: "Add task" }).click();
  const form = page.getByRole("form", { name: "New task" });
  await form.getByRole("textbox", { name: "Task title" }).fill(`${stamp} picker child`);
  const parent = form.getByRole("combobox", { name: "Parent task" });
  await parent.fill(wbs);
  const option = form.getByRole("option", { name: new RegExp(`^${wbs.replace(/\./g, "\\.")} · `) }).first();
  await expect(option).toBeVisible({ timeout: 10_000 });
  // Never more than 50 choices drawn.
  expect(await form.getByRole("listbox").getByRole("option").count()).toBeLessThanOrEqual(50);
  const parentTitle = ((await option.textContent()) ?? "").split(" · ").slice(1).join(" · ").trim();
  expect(parentTitle).not.toBe("");
  await option.click();
  await expect(parent).toHaveValue(new RegExp(`^${wbs.replace(/\./g, "\\.")} · `));
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText(`Added ${stamp} picker child`)).toBeVisible({ timeout: 30_000 });
  await find.fill(`${stamp} picker`);
  const child = page.locator("tbody tr").filter({ hasText: `${stamp} picker child` });
  await expect(child).toHaveCount(1);
  // It went under the parent picked: its own panel names it.
  await child.getByRole("link").first().click();
  await expect(page.getByRole("dialog", { name: `${stamp} picker child` })).toContainText(parentTitle, { timeout: 30_000 });

  // ---- Board: each column draws only the cards near the screen.
  const b0 = Date.now();
  await page.goto(`/projects/${BIG}/tasks/board`);
  const cards = page.locator("li[data-due-state]");
  await expect(cards.first()).toBeVisible({ timeout: 120_000 });
  console.log(`board ready in ${Date.now() - b0} ms`);
  expect(await cards.count()).toBeLessThan(4 * 150);
  await expect(page.locator('li[data-virtual-pad="bottom"]').first()).toBeAttached();
  await page.getByRole("searchbox", { name: "Find a task" }).fill(`${stamp} picker child`);
  await expect(cards).toHaveCount(1, { timeout: 10_000 });
  await page.screenshot({ path: "test-results/task-lists-large-2-board.png" });
  await ctx.close();
});
