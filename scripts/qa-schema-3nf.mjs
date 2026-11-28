/**
 * Live schema: tenant org_id backfill + extra jsonb promotion.
 *   node scripts/qa-schema-3nf.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/score-lift");

const result = {
  ok: false,
  health: null,
  extra: {},
  orgId: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

function sql(q) {
  return execSync(
    `docker exec pm-tu-postgres psql -U pmtu -d pmtu -At -c ${JSON.stringify(q)}`,
    { encoding: "utf8" }
  ).trim();
}

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pathName = new URL(page.url()).pathname;
    if (pathName.includes("/login/mfa")) {
      throw new Error(`MFA was supposed to be off; landed ${page.url()}`);
    }
    if (!pathName.startsWith("/login")) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const page = await context.newPage();

try {
  fs.mkdirSync(OUT, { recursive: true });
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check("health ok", result.health.ok === true);
  check("sql sot", result.health.persistence?.sql_sot === true);
  check("rls", result.health.persistence?.rls === true);

  result.extra.task_dependencies = Number(
    sql(
      "SELECT COUNT(*) FROM task_dependencies WHERE extra IS NOT NULL AND extra <> '{}'::jsonb"
    )
  );
  result.extra.import_batches = Number(
    sql(
      "SELECT COUNT(*) FROM schedule_import_batches WHERE extra IS NOT NULL AND extra <> '{}'::jsonb"
    )
  );
  result.extra.deadlines = Number(
    sql(
      "SELECT COUNT(*) FROM contract_deadlines WHERE extra IS NOT NULL AND extra <> '{}'::jsonb"
    )
  );
  check("task_dependencies extra empty", result.extra.task_dependencies === 0);
  check("import batch extra empty", result.extra.import_batches === 0);
  check("deadline extra empty", result.extra.deadlines === 0);

  result.orgId.resources = sql(
    "SELECT COUNT(*) FILTER (WHERE org_id IS NULL), COUNT(*) FROM schedule_resources"
  );
  result.orgId.members = sql(
    "SELECT COUNT(*) FILTER (WHERE org_id IS NULL), COUNT(*) FROM project_members"
  );
  const [nullRes, totalRes] = result.orgId.resources.split("|").map(Number);
  const [nullMem, totalMem] = result.orgId.members.split("|").map(Number);
  check("resources have org_id", nullRes === 0 && totalRes > 0, result.orgId.resources);
  check("members have org_id", nullMem === 0 && totalMem > 0, result.orgId.members);

  await login(page);
  await page.goto(`${BASE}/settings`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  await page.screenshot({
    path: path.join(OUT, "schema-3nf-settings.png"),
    fullPage: false,
  });
  result.ok = true;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "schema-3nf-qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
