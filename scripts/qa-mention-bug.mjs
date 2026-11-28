/**
 * QA: CHAG-01 @mention picker lists project team + org Admin, not empty.
 * Vince (off roster) stays hidden. Picker is visible (not clipped).
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/mention-bug");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";

function check(result, name, ok, detail) {
  result.checks.push({ name, ok, detail: detail ?? null });
  if (!ok) throw new Error(`${name}: ${detail ?? "failed"}`);
}

function loadEnv() {
  const file = path.join(ROOT, ".env.postgres");
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

async function sql(text, values = []) {
  const env = loadEnv();
  const client = new pg.Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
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

async function shot(page, result, name) {
  const file = path.join(OUT_DIR, name);
  await page.screenshot({ path: file, fullPage: false });
  const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
  result.shots[name] = { file, bytes };
  if (bytes < 1000) throw new Error(`screenshot tiny: ${file}`);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
const result = {
  ok: false,
  outDir: OUT_DIR,
  checks: [],
  shots: {},
  health: null,
};

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  await unlock("pm@pm-tu.local");
  await page.addInitScript(() => {
    localStorage.setItem("pm-tu-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await login(page, "pm@pm-tu.local", "Password123!");

  const tasks = await sql(
    `SELECT id, title FROM tasks
     WHERE project_id = $1 AND deleted_at IS NULL
     ORDER BY wbs_code NULLS LAST, title
     LIMIT 1`,
    [PROJECT_ID]
  );
  check(result, "has-task", tasks.length > 0);
  const taskId = tasks[0].id;

  await page.goto(
    `${BASE}/projects/${PROJECT_ID}/tasks?task=${taskId}`,
    { waitUntil: "domcontentloaded", timeout: 45000 }
  );
  const comment = page.getByRole("combobox", { name: "Comment" });
  await comment.waitFor({ timeout: 20000 });
  await comment.click();
  await comment.pressSequentially("@", { delay: 40 });
  const listbox = page.getByRole("listbox", { name: "Mention a person" });
  await listbox.waitFor({ state: "visible", timeout: 12000 });
  const empty = listbox.getByTestId("mention-empty");
  const options = listbox.getByTestId("mention-option");
  await options.first().waitFor({ timeout: 8000 });
  const texts = await options.allTextContents();
  result.options = texts;
  check(result, "picker-not-empty", texts.length >= 1, String(texts.length));
  check(
    result,
    "picker-has-team",
    texts.some((t) => /Sara Site/i.test(t)),
    texts.join(" | ")
  );
  check(
    result,
    "picker-has-admin",
    texts.some((t) => /Admin/i.test(t)),
    texts.join(" | ")
  );
  check(
    result,
    "picker-hides-vince",
    !texts.some((t) => /Vince/i.test(t)),
    texts.join(" | ")
  );
  check(result, "no-empty-message", (await empty.count()) === 0);
  const box = await listbox.boundingBox();
  check(
    result,
    "picker-on-screen",
    Boolean(box && box.height > 20 && box.y >= 0 && box.y < 900),
    JSON.stringify(box)
  );
  await shot(page, result, "picker-team-admin.png");

  await comment.pressSequentially("Sara", { delay: 40 });
  await page.waitForTimeout(300);
  const filtered = await options.allTextContents();
  check(
    result,
    "filters-to-sara",
    filtered.some((t) => /Sara/i.test(t)) && filtered.length <= 2,
    filtered.join(" | ")
  );
  await shot(page, result, "picker-filter-sara.png");
  await options.filter({ hasText: /Sara/i }).first().click();
  const value = await comment.inputValue();
  check(result, "inserted-sara", /@Sara Site/.test(value), value);
  await shot(page, result, "mention-inserted.png");

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.error = String(err?.stack ?? err);
} finally {
  fs.writeFileSync(
    path.join(OUT_DIR, "qa.json"),
    JSON.stringify(result, null, 2)
  );
  await browser.close();
  console.log(
    JSON.stringify(
      {
        ok: result.ok,
        error: result.error,
        checks: result.checks,
        options: result.options,
      },
      null,
      2
    )
  );
  if (!result.ok) process.exit(1);
}
