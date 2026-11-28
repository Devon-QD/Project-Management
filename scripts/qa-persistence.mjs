#!/usr/bin/env node
/**
 * QA: drive prod UI to create a project + tasks (phase "create"), or verify
 * they still exist after a rebuild/restart (phase "verify").
 *
 *   node scripts/qa-persistence.mjs create   → prints JSON { projectId, name }
 *   node scripts/qa-persistence.mjs verify <projectId> <name>
 */
import { chromium } from "@playwright/test";

const BASE = process.env.PM_TU_URL ?? "http://127.0.0.1:3000";
const [phase, projectIdArg, nameArg] = process.argv.slice(2);
const shots = process.env.QA_SHOTS ?? "/tmp";

async function login(page) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill("admin@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/login\/mfa|\/$/, { timeout: 15_000 });
  if (page.url().includes("/login/mfa")) {
    await page.locator('input[name="code"]').fill("123456");
    await page
      .getByRole("button", { name: /verify|continue|confirm/i })
      .click();
  }
  await page
    .getByRole("heading", { name: "Portfolio" })
    .waitFor({ timeout: 15_000 });
}

async function create(page) {
  const name = `Persistence check ${new Date().toISOString().slice(11, 19)}`;
  await page.goto(`${BASE}/projects/new`);
  await page.getByText("Custom / blank", { exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Continue" }).last().click();
  await page.getByLabel("Starter task 1").fill("Survey site");
  await page.getByRole("button", { name: "Add another task" }).click();
  await page.getByLabel("Starter task 2").fill("Order rebar");
  await page.getByRole("button", { name: "New project" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}/, { timeout: 15_000 });
  const projectId = page.url().match(/projects\/([0-9a-f-]{36})/)[1];

  await page.goto(`${BASE}/projects/${projectId}/tasks`);
  await page.getByRole("button", { name: "New task" }).first().click();
  const form = page.getByRole("form", { name: "New task" });
  await form.locator('input[name="title"]').fill("Pour foundation");
  await form.getByRole("button", { name: "Add task" }).click();
  await page.getByText("Pour foundation").first().waitFor({ timeout: 10_000 });
  await page.screenshot({
    path: `${shots}/qa-persist-create.png`,
    fullPage: true,
  });
  return { projectId, name };
}

async function verify(page, projectId, name) {
  await page.goto(`${BASE}/projects`);
  const portfolio = await page.content();
  const demoCount = (portfolio.match(/Chaguaramas Jetty Upgrade/g) ?? [])
    .length;
  await page.goto(`${BASE}/projects/${projectId}/tasks`);
  const body = await page.content();
  const result = {
    projectFound: body.includes(name),
    tasks: ["Survey site", "Order rebar", "Pour foundation"].map((t) => [
      t,
      body.includes(t),
    ]),
    demoProjectMentionsOnPortfolio: demoCount,
  };
  await page.screenshot({
    path: `${shots}/qa-persist-verify.png`,
    fullPage: true,
  });
  await page.goto(`${BASE}/settings/audit?project=${projectId}`);
  await page.getByRole("heading", { name: "Audit" }).waitFor();
  const firstRow = page.locator("tbody tr").first();
  await firstRow.click();
  await page.screenshot({
    path: `${shots}/qa-persist-audit.png`,
    fullPage: true,
  });
  result.auditSummary =
    (await page.locator("text=/of [0-9,]+ events/").first().textContent()) ??
    null;
  return result;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
try {
  await login(page);
  const out =
    phase === "create"
      ? await create(page)
      : await verify(page, projectIdArg, nameArg);
  console.log(JSON.stringify(out, null, 2));
} catch (err) {
  await page.screenshot({
    path: `${shots}/qa-persist-error.png`,
    fullPage: true,
  });
  console.error("QA failed:", err.message, "url:", page.url());
  process.exitCode = 1;
} finally {
  await browser.close();
}
