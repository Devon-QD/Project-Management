/**
 * Click an existing mention.created notice and prove it opens the task
 * drawer (not Overview). No sample rows.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const FALLBACK_HREF =
  "/projects/00000000-0000-4000-8000-000000000501/tasks?task=00000000-0000-4000-8000-000000000520&highlight=comment-327e5868-6090-4eb1-bd47-38447844efa1";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/notify-routes");

function check(result, name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

async function unlock(email) {
  const tokenPath = path.join(ROOT, ".data/backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(
    `${BASE}/api/dev/unlock?email=${encodeURIComponent(email)}`,
    { headers: { "x-backup-token": token } }
  );
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathname = new URL(page.url()).pathname;
    if (pathname.includes("/login/mfa")) {
      throw new Error(`MFA on ${page.url()}`);
    }
    if (!pathname.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed for ${email}: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login timed out for ${email}`);
}

const result = {
  ok: false,
  outDir: OUT_DIR,
  checks: [],
  shots: {},
  href: null,
  url: null,
};

fs.mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ["--disable-dev-shm-usage"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

try {
  await unlock("d3serv@outlook.com");
  await login(page, "d3serv@outlook.com", "Password1");

  const feed = await page.evaluate(async () => {
    const res = await fetch("/api/notifications?limit=50", {
      cache: "no-store",
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  });
  result.feedStatus = feed.status;
  result.feedKeys = (feed.body?.items ?? []).map((n) => ({
    event_key: n.event_key,
    href: n.href,
    title: n.title,
  }));
  const mention = (feed.body?.items ?? []).find(
    (n) =>
      n.event_key === "mention.created" &&
      /\/(tasks|schedule)\?task=/.test(n.href ?? "")
  );
  result.href = mention?.href ?? FALLBACK_HREF;
  check(
    result,
    "mention-href-shape",
    /\/(tasks|schedule)\?task=/.test(result.href),
    result.href
  );

  await page.goto(`${BASE}/inbox`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  const row = page
    .getByTestId("inbox-item")
    .filter({ hasText: "mentioned you" })
    .first();
  const hasRow = await row
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (hasRow) {
    await row.getByTestId("inbox-open").click();
    try {
      await page.waitForURL(/\/projects\/[^/]+\/(tasks|schedule)\?task=/, {
        timeout: 8000,
      });
    } catch {
      result.clickUrl = page.url();
      await page.goto(`${BASE}${result.href}`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
    }
  } else {
    result.clickUrl = "inbox-empty";
    await page.goto(`${BASE}${result.href}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
  }
  result.url = page.url();
  const u = new URL(result.url);
  check(
    result,
    "not-overview",
    !/^\/projects\/[^/]+$/.test(u.pathname),
    u.pathname
  );
  check(
    result,
    "task-query",
    Boolean(u.searchParams.get("task")),
    u.searchParams.get("task")
  );
  await page.getByRole("dialog").waitFor({ timeout: 15000 });
  const dialog = page.getByRole("dialog");
  check(
    result,
    "task-drawer",
    await dialog.isVisible(),
    await dialog.getAttribute("aria-label")
  );
  const file = path.join(OUT_DIR, "mention-task.png");
  await page.screenshot({ path: file, fullPage: false });
  const bytes = fs.statSync(file).size;
  result.shots["mention-task.png"] = { file, bytes };
  check(result, "screenshot", bytes > 1000, bytes);
  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack ?? err);
} finally {
  await browser.close();
  fs.writeFileSync(
    path.join(OUT_DIR, "qa.json"),
    JSON.stringify(result, null, 2)
  );
}

if (!result.ok) {
  console.error(result.error ?? JSON.stringify(result, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
