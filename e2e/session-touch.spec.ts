import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

/**
 * Keeping someone signed in while they work (1.45.1): activity slides the
 * session cookie with POST /api/auth/touch, a plain request. It used to be a
 * server action, and a server action that sets a cookie makes Next.js send
 * the whole current page back with its reply. The Orion audit found the same
 * cost (fb8538c); its throttle and cross-site checks are folded in here.
 */

const SESSION = "pm_tu_session";
const IDLE_MINUTES = 30; // DEFAULT_AUTH_POLICY.idle_timeout_minutes
const WARNING_SECONDS = 60; // IDLE_WARNING_SECONDS

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "pm@pm-tu.local");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function sessionCookie(context: BrowserContext) {
  const c = (await context.cookies()).find((x) => x.name === SESSION);
  expect(c, "session cookie").toBeTruthy();
  return c!;
}

/**
 * Wait until no code chunk is loading. Jumping the fake clock 29 minutes
 * while one loads fires webpack's two-minute load timeout at once: a
 * ChunkLoadError and "Something broke" (seen on the production build, on
 * 1.39.1 as well). Checked twice, so a chunk that starts just after the
 * first check is waited for too.
 */
async function noChunkLoading(page: Page) {
  const loading = () => page.locator("script[data-webpack]").count();
  await expect
    .poll(
      async () => {
        const n = await loading();
        if (n) return n;
        await page.waitForTimeout(300);
        return loading();
      },
      { timeout: 15_000 }
    )
    .toBe(0);
}

function watchTouches(page: Page): Response[] {
  const seen: Response[] = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname === "/api/auth/touch" && r.request().method() === "POST") seen.push(r);
  });
  return seen;
}

test.describe("session keep-alive", () => {
  test("activity slides the session with a plain request", async ({ page, context, request }) => {
    const touches = watchTouches(page);
    await login(page);
    await expect(page.locator("main").first()).toBeVisible();

    // The first activity on a page touches straight away (then once a minute).
    // Keep moving, as a person does: Home shows before its scripts are ready,
    // and moves made before then go unheard.
    let x = 200;
    await expect
      .poll(
        async () => {
          await page.mouse.move((x += 10), 240);
          return touches.length;
        },
        { timeout: 15_000 }
      )
      .toBeGreaterThan(0);
    const touch = touches[0]!;
    expect(touch.status()).toBe(200);
    expect(await touch.json()).toEqual({ ok: true });
    expect(touch.request().headers()["next-action"]).toBeUndefined();
    expect(touch.headers()["content-type"]).toContain("application/json");
    expect(touch.headers()["cache-control"]).toContain("no-store");

    const first = await sessionCookie(context);
    const nowS = Date.now() / 1000;
    expect(first.httpOnly).toBe(true);
    expect(first.expires).toBeGreaterThan(nowS + IDLE_MINUTES * 60 - 5);
    expect(first.expires).toBeLessThanOrEqual(nowS + 2 * IDLE_MINUTES * 60 + 5);

    // Throttled: more activity within the minute sends nothing more.
    const count = touches.length;
    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(1_500);
    expect(touches.length).toBe(count);

    // Touching again later moves the expiry forward, and the page still works.
    await page.waitForTimeout(1_100);
    const again = await page.evaluate(async () => {
      const r = await fetch("/api/auth/touch", { method: "POST", cache: "no-store" });
      return r.status;
    });
    expect(again).toBe(200);
    const second = await sessionCookie(context);
    expect(second.expires).toBeGreaterThan(first.expires);
    expect(second.value).not.toBe(first.value);
    const home = await page.request.get("/", { maxRedirects: 0 });
    expect(home.status()).toBeLessThan(400);
    expect(home.headers()["location"] ?? "").not.toContain("/login");

    // Without a session the route sends the browser to sign in; it never sets one.
    const anon = await request.post("/api/auth/touch", { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(anon.status());
    expect(anon.headers()["location"] ?? "").toContain("/login");
    expect(anon.headers()["set-cookie"] ?? "").not.toContain(`${SESSION}=`);
  });

  test("the idle warning keeps the session, and ignoring it signs out for good", async ({ page, context, playwright }) => {
    await page.clock.install();
    const touches = watchTouches(page);
    await login(page);
    await expect(page.locator("main").first()).toBeVisible();

    // Idle until the warning shows, then stay signed in.
    const warnAfter = (IDLE_MINUTES * 60 - WARNING_SECONDS + 1) * 1000;
    await noChunkLoading(page);
    await page.clock.fastForward(warnAfter);
    const warning = page.getByRole("dialog").filter({ hasText: "Still there?" });
    await expect(warning).toBeVisible();
    const before = touches.length;
    await warning.getByRole("button", { name: "Stay signed in" }).click();
    await expect(warning).toBeHidden();
    await expect.poll(() => touches.length, { timeout: 15_000 }).toBeGreaterThan(before);
    expect(touches.at(-1)!.status()).toBe(200);
    expect(page.url()).not.toContain("/login");

    // Idle again and let the countdown run out: signed out.
    const cookie = await sessionCookie(context);
    await noChunkLoading(page);
    await page.clock.fastForward(warnAfter);
    await expect(warning).toBeVisible();
    await page.clock.runFor(WARNING_SECONDS * 1000 + 2_000);
    await page.waitForURL((u) => u.pathname.startsWith("/login"), { timeout: 30_000 });

    // The signed-out cookie can no longer be slid.
    const other = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    const stale = await other.post("/api/auth/touch", {
      maxRedirects: 0,
      headers: { cookie: `${SESSION}=${cookie.value}` },
    });
    expect(stale.status()).toBe(401);
    expect(stale.headers()["set-cookie"] ?? "").not.toContain(`${SESSION}=`);
    await other.dispose();
  });

  test("the touch route refuses cross-site requests", async ({ page }) => {
    await login(page);
    const res = await page.request.post("/api/auth/touch", { headers: { "sec-fetch-site": "cross-site" } });
    expect(res.status()).toBe(403);
    expect(res.headers()["set-cookie"] ?? "").not.toContain(`${SESSION}=`);
  });
});
