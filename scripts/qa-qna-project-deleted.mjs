/** Screenshot /projects after leftover QNA-* QA projects were deleted. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/qna-project-deleted.png");
const JSON_OUT = path.join(STORE, "media/qna-project-deleted.json");
const LIVE = ["CHAG-01", "PRJ-003", "PRJ-007"];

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
  await page.waitForURL(
    (u) =>
      u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
  }
}

const result = {
  ok: false,
  shot: SHOT,
  codes: [],
  health: null,
  errors: [],
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await page.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
  document.documentElement.classList.add("dark");
  document.documentElement.classList.remove("light");
});

try {
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
  result.unlock = await unlock("d3serv@outlook.com");
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await login(page, "d3serv@outlook.com", "Password1");

  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("projects-list-row").first().waitFor({ timeout: 20000 });
  const rows = page.locator('[data-testid="projects-list-row"]');
  const n = await rows.count();
  const codes = [];
  for (let i = 0; i < n; i++) {
    codes.push((await rows.nth(i).getAttribute("data-project-code")) ?? "");
  }
  result.codes = codes;
  const qna = codes.filter((c) => /^QNA-/i.test(c));
  if (qna.length) throw new Error(`QNA still on list: ${qna.join(", ")}`);
  if (codes.sort().join(",") !== [...LIVE].sort().join(",")) {
    throw new Error(`list not live-only: ${codes.join(", ")}`);
  }
  await page.screenshot({ path: SHOT, fullPage: false });
  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  await page.screenshot({ path: SHOT, fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}

fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
