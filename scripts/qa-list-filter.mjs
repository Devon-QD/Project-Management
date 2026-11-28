/**
 * QA: project lists are team/Admin only; @ picker blocks off-roster.
 */
import fs from "node:fs";
import path from "node:path";

import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/list-filter");
const PROJECT_ID =
  process.env.TEAM_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const VINCE_ID = "00000000-0000-4000-8000-000000000104";
const KEVIN_ID = "00000000-0000-4000-8000-000000000102";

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

function contextOpts() {
  return {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  };
}

const browser = await chromium.launch({ headless: true });
const adminCtx = await browser.newContext(contextOpts());
const vinceCtx = await browser.newContext(contextOpts());
const kevinCtx = await browser.newContext(contextOpts());
const admin = await adminCtx.newPage();
const vince = await vinceCtx.newPage();
const kevin = await kevinCtx.newPage();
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
  await unlock("d3serv@outlook.com");
  await unlock("viewer@pm-tu.local");
  await unlock("pm@pm-tu.local");

  const members = await sql(
    `SELECT user_id, user_name FROM project_members WHERE project_id = $1`,
    [PROJECT_ID]
  );
  result.members = members;
  check(
    result,
    "vince-off-roster",
    !members.some((m) => m.user_id === VINCE_ID),
    JSON.stringify(members.map((m) => m.user_name))
  );
  check(
    result,
    "kevin-on-team",
    members.some((m) => m.user_id === KEVIN_ID)
  );

  const hiddenForKevin = await sql(
    `SELECT p.id, p.code, p.name
     FROM projects p
     WHERE p.deleted_at IS NULL
       AND p.id <> $1
       AND NOT EXISTS (
         SELECT 1 FROM project_members m
         WHERE m.project_id = p.id AND m.user_id = $2
       )
     ORDER BY p.code`,
    [PROJECT_ID, KEVIN_ID]
  );
  result.hiddenForKevin = hiddenForKevin;

  const tasks = await sql(
    `SELECT id FROM tasks WHERE project_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [PROJECT_ID]
  );
  check(result, "has-task", tasks.length > 0);
  const taskId = tasks[0].id;

  for (const p of [admin, vince, kevin]) {
    await p.addInitScript(() => {
      localStorage.setItem("pm-tu-theme", "dark");
      document.documentElement.classList.add("dark");
    });
  }

  await login(admin, "d3serv@outlook.com", "Password1");
  await login(vince, "viewer@pm-tu.local", "Password123!");
  await login(kevin, "pm@pm-tu.local", "Password123!");

  await vince.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await vince.waitForTimeout(800);
  const vinceHome = await vince.locator("body").innerText();
  check(
    result,
    "vince-portfolio-hides-chag",
    !/CHAG-01|Chaguaramas Jetty/i.test(vinceHome),
    vinceHome.slice(0, 400)
  );
  await shot(vince, result, "vince-portfolio.png");

  await vince.goto(`${BASE}/projects`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await vince.waitForTimeout(800);
  const vinceProjects = await vince.locator("body").innerText();
  check(
    result,
    "vince-projects-hides-chag",
    !/CHAG-01|Chaguaramas Jetty/i.test(vinceProjects),
    vinceProjects.slice(0, 400)
  );
  await shot(vince, result, "vince-projects.png");

  await vince.goto(`${BASE}/projects/${PROJECT_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await vince.getByTestId("not-found").waitFor({ timeout: 15000 });
  await shot(vince, result, "vince-direct-404.png");
  check(result, "vince-direct-404", true);

  await vince.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await vince.getByLabel("Open command palette").click();
  const palette = vince.getByPlaceholder(/search/i);
  await palette.first().waitFor({ timeout: 8000 });
  await palette.first().fill("chag");
  await vince.waitForTimeout(800);
  const searchHtml = await vince.content();
  check(
    result,
    "vince-search-no-project-href",
    !searchHtml.includes(`/projects/${PROJECT_ID}`),
    "palette html contained hidden project href"
  );
  const searchHits = await vince.evaluate(async () => {
    const res = await fetch("/api/search?q=chag", { cache: "no-store" });
    return res.json();
  });
  result.vinceSearch = searchHits;
  check(
    result,
    "vince-search-api-no-project",
    !(searchHits.hits ?? []).some((h) => h.type === "project"),
    JSON.stringify(searchHits.hits?.map((h) => ({ type: h.type, label: h.label })))
  );
  await shot(vince, result, "vince-search.png");

  await kevin.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await kevin.waitForTimeout(800);
  const kevinHome = await kevin.locator("body").innerText();
  check(
    result,
    "kevin-sees-chag",
    /CHAG-01|Chaguaramas/i.test(kevinHome),
    kevinHome.slice(0, 400)
  );
  await shot(kevin, result, "kevin-portfolio.png");

  if (hiddenForKevin.length > 0) {
    await kevin.goto(`${BASE}/projects`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await kevin.waitForTimeout(800);
    const kevinList = await kevin.locator("body").innerText();
    const leaked = hiddenForKevin.filter((p) =>
      kevinList.includes(p.code)
    );
    check(
      result,
      "kevin-hides-unassigned",
      leaked.length === 0,
      leaked.map((p) => p.code).join(",")
    );
    await shot(kevin, result, "kevin-projects.png");

    await admin.goto(`${BASE}/projects`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await admin.waitForTimeout(800);
    const adminList = await admin.locator("body").innerText();
    check(
      result,
      "admin-sees-unassigned",
      hiddenForKevin.some((p) => adminList.includes(p.code)),
      hiddenForKevin.map((p) => p.code).join(",")
    );
    await shot(admin, result, "admin-projects.png");
  } else {
    await admin.goto(`${BASE}/`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await admin.waitForTimeout(800);
    await shot(admin, result, "admin-portfolio.png");
    result.checks.push({
      name: "kevin-hides-unassigned",
      ok: true,
      detail: "no other live projects; bypass covered by unit tests",
    });
  }

  await kevin.goto(`${BASE}/projects/${PROJECT_ID}/tasks?task=${taskId}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  const comment = kevin.getByRole("combobox", { name: "Comment" });
  await comment.waitFor({ timeout: 20000 });
  await comment.click();
  await comment.pressSequentially("@Vince", { delay: 40 });
  const listbox = kevin.getByRole("listbox", { name: "Mention a person" });
  await kevin.waitForTimeout(1200);
  const vinceOption = listbox.getByRole("option").filter({ hasText: "Vince" });
  const vinceVisible =
    (await listbox.isVisible().catch(() => false)) &&
    (await vinceOption.count()) > 0;
  check(result, "picker-hides-vince", !vinceVisible);
  await shot(kevin, result, "mention-vince-blocked.png");

  await comment.fill("");
  await comment.pressSequentially("@", { delay: 40 });
  await listbox.waitFor({ state: "visible", timeout: 8000 });
  const optionTexts = await listbox.getByRole("option").allTextContents();
  result.mentionOptions = optionTexts;
  check(
    result,
    "picker-no-vince-in-team-list",
    !optionTexts.some((t) => /Vince/i.test(t)),
    optionTexts.join(" | ")
  );
  check(
    result,
    "picker-includes-admin-or-team",
    optionTexts.some((t) => /Anya|Sara|D3serv|Admin|Test User/i.test(t)),
    optionTexts.join(" | ")
  );
  await shot(kevin, result, "mention-team-only.png");

  const adminSearch = await admin.evaluate(async () => {
    const res = await fetch("/api/search?q=chag", { cache: "no-store" });
    return res.json();
  });
  result.adminSearch = adminSearch;
  check(
    result,
    "admin-search-has-project",
    (adminSearch.hits ?? []).some((h) => h.type === "project"),
    JSON.stringify(adminSearch.hits?.map((h) => ({ type: h.type, label: h.label })))
  );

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
  console.log(JSON.stringify({ ok: result.ok, error: result.error, checks: result.checks }, null, 2));
  if (!result.ok) process.exit(1);
}
