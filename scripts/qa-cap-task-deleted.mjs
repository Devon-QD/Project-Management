/** Screenshot CHAG-01 tasks after CAP/CMU load-test rows were deleted. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/cap-task-deleted.png");
const PROJECT = "00000000-0000-4000-8000-000000000501";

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
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    const alert = page.getByRole("alert");
    if (await alert.count()) {
      const text = ((await alert.first().textContent()) ?? "").trim();
      if (text) throw new Error(`login failed: ${text}`);
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

const result = {
  ok: false,
  shot: SHOT,
  health: null,
  search: null,
  taskTitles: [],
  prTitles: [],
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

  await page.goto(`${BASE}/projects/${PROJECT}/tasks`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("button", { name: "New task" }).waitFor({ timeout: 20000 });

  result.taskTitles = await page.locator("table tbody a").allTextContents();
  const capOnPage = result.taskTitles.filter((t) =>
    /^(CAP-TASK|CMU-TASK)\b/i.test(t.trim())
  );
  if (capOnPage.length) {
    throw new Error(`tasks page still lists ${JSON.stringify(capOnPage)}`);
  }

  await page.getByRole("button", { name: "Open command palette" }).click();
  const search = page.getByLabel("Command search");
  await search.waitFor({ timeout: 10000 });
  await search.fill("CAP-TASK");
  await page.waitForTimeout(600);
  const searchRes = await fetch(
    `${BASE}/api/search?q=${encodeURIComponent("CAP-TASK")}`,
    { headers: { cookie: (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ") } }
  ).then((r) => r.json());
  result.search = searchRes;
  const taskHits = (searchRes.hits ?? []).filter(
    (h) => h.type === "task" && /CAP-TASK|CMU-TASK/i.test(h.label ?? "")
  );
  if (taskHits.length) {
    throw new Error(`search still returns ${JSON.stringify(taskHits)}`);
  }

  await page.screenshot({ path: SHOT, fullPage: false });

  await page.keyboard.press("Escape");
  await page.goto(`${BASE}/procurement/requests`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const body = (await page.locator("body").innerText()) ?? "";
  if (/\bCAP-PR\b|\bCMU-PR\b/.test(body)) {
    throw new Error("procurement requests page still shows CAP-PR or CMU-PR");
  }
  result.prPageHasLoadTest = false;
  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  const fail = path.join(path.dirname(SHOT), "cap-task-deleted-failure.png");
  await page.screenshot({ path: fail, fullPage: true }).catch(() => {});
  result.failShot = fail;
} finally {
  await browser.close();
}

const jsonPath = path.join(STORE, "media/cap-task-deleted.json");
fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
