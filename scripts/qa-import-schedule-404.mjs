/**
 * Successful /projects/new schedule import must open a real Gantt page
 * (not the global 404). Cleans up the QA-created project afterwards.
 * Does not seed sample rows. Existing Adventure Housing is left in place.
 *   node scripts/qa-import-schedule-404.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/import-schedule-404");
const EXISTING = "fd03719a-6488-44f4-8f9e-5dde7e110a83";
const STAMP = `Import flush ${Date.now().toString(36)}`;
const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);

const result = {
  ok: false,
  health: null,
  version: null,
  existing: {},
  created: {},
  deleted: null,
  checks: [],
  shots: {},
  errors: [],
};

function check(name, ok, detail = "") {
  result.checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sampleXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>${STAMP}</Name>
  <Title>${STAMP}</Title>
  <CalendarUID>1</CalendarUID>
  <MinutesPerDay>480</MinutesPerDay>
  <HoursPerDay>8</HoursPerDay>
  <Calendars>
    <Calendar>
      <UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
      <WeekDays>
        <WeekDay><DayType>1</DayType><DayWorking>0</DayWorking></WeekDay>
        <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>3</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>4</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>5</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>6</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>7</DayType><DayWorking>0</DayWorking></WeekDay>
      </WeekDays>
    </Calendar>
  </Calendars>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>${STAMP}</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
    <Task>
      <UID>1</UID><ID>1</ID><Name>${STAMP} Civil</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
      <Summary>1</Summary><Start>2026-02-02T08:00:00</Start><Finish>2026-02-20T17:00:00</Finish>
      <PercentComplete>40</PercentComplete>
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID><Name>${STAMP} Mobilise</Name><OutlineLevel>2</OutlineLevel><WBS>1.1</WBS>
      <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish>
      <PercentComplete>100</PercentComplete>
    </Task>
  </Tasks>
</Project>`;
}

async function unlock() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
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
      await page.getByLabel(/Authenticator code|code/i).fill("123456");
      await page
        .getByRole("button", { name: /verify|continue|sign in/i })
        .click();
      continue;
    }
    if (!pathName.startsWith("/login")) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

function is404(page) {
  return page.getByRole("heading", { name: "Page not found" });
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});

try {
  result.unlock = await unlock();
  const healthRes = await fetch(`${BASE}/api/health`);
  result.health = await healthRes.json().catch(() => ({
    status: healthRes.status,
  }));
  result.version = result.health?.version ?? result.health?.build ?? null;
  check("health ok", result.health?.ok === true, JSON.stringify(result.health?.persistence));

  await login(page);

  await page.goto(`${BASE}/projects/${EXISTING}/schedule`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForTimeout(800);
  const existing404 = await is404(page).count();
  result.existing = {
    url: page.url(),
    notFound: existing404 > 0,
    title: await page.locator("h1, h2").first().textContent().catch(() => null),
  };
  await shot(page, "existing-adventure-schedule");
  check(
    "existing Adventure schedule is not 404",
    existing404 === 0 && /\/projects\/fd03719a-6488-44f4-8f9e-5dde7e110a83\/schedule/.test(page.url()),
    result.existing.url
  );

  await page.goto(`${BASE}/projects/new`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.waitFor({ timeout: 10000 });
  const tmp = path.join(OUT, "flush-check.xml");
  fs.writeFileSync(tmp, sampleXml());
  await wizard.locator('input[type="file"]').setInputFiles(tmp);
  await expectNext(page, wizard);
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await shot(page, "wizard-summary");
  await wizard.getByRole("button", { name: "Create project & import" }).click();
  await page.waitForURL(/\/projects\/.+\/schedule/, { timeout: 60000 });
  await page.waitForTimeout(1200);
  const landed = page.url();
  const id = landed.match(/\/projects\/([^/]+)\/schedule/)?.[1] ?? null;
  const created404 = await is404(page).count();
  result.created = {
    url: landed,
    id,
    notFound: created404 > 0,
    heading: await page.getByRole("heading", { name: "Page not found" }).count(),
  };
  await shot(page, "after-import-schedule");
  check("import redirect is a schedule URL", Boolean(id) && id !== EXISTING, landed);
  check("import schedule is not 404", created404 === 0, landed);
  const civil = page.getByRole("button", { name: `${STAMP} Civil` }).first();
  const sawTask = await civil.isVisible().catch(() => false);
  check("imported task visible on Gantt", sawTask, STAMP);

  if (id && created404 === 0) {
    await page.goto(`${BASE}/projects/${id}/settings`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    const trigger = page.getByRole("button", { name: /delete project/i });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ timeout: 8000 });
    await dialog.getByRole("button", { name: /^Delete project$/i }).click();
    await page.waitForURL(/\/projects\/?$/, { timeout: 20000 }).catch(() => {});
    result.deleted = { id, url: page.url() };
    check("cleaned up flush-check project", true, id);
  } else {
    check("cleaned up flush-check project", false, "left in place because import 404'd");
  }

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.errors.push(String(err?.stack || err));
  result.ok = false;
  await shot(page, "error").catch(() => {});
} finally {
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
  console.log(JSON.stringify({ ok: result.ok, version: result.version, created: result.created }, null, 2));
  if (!result.ok) process.exit(1);
}

async function expectNext(page, wizard) {
  await wizard.getByRole("button", { name: "Next" }).waitFor({ timeout: 20000 });
}
