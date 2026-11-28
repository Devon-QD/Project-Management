/**
 * MS Project XML wizard + Gantt (d3serv admin + MFA).
 *   node scripts/qa-msp-xml.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE_MEDIA = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/msp-xml.png"
);
const OUT = process.env.MSP_XML_SHOT ?? STORE_MEDIA;
const DEMO = "00000000-0000-4000-8000-000000000501";
const STAMP = `MSPQA ${Date.now().toString(36)}`;

function sampleXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>${STAMP}</Name>
  <Title>${STAMP}</Title>
  <CalendarUID>1</CalendarUID>
  <MinutesPerDay>480</MinutesPerDay>
  <HoursPerDay>8</HoursPerDay>
  <CurrencyCode>USD</CurrencyCode>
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
      <PercentComplete>100</PercentComplete><Work>PT40H0M0S</Work><Cost>12000</Cost>
      <BaselineStart>2026-02-02T08:00:00</BaselineStart><BaselineFinish>2026-02-06T17:00:00</BaselineFinish>
    </Task>
    <Task>
      <UID>3</UID><ID>3</ID><Name>${STAMP} Piling</Name><OutlineLevel>2</OutlineLevel><WBS>1.2</WBS>
      <Start>2026-02-09T08:00:00</Start><Finish>2026-02-20T17:00:00</Finish>
      <PercentComplete>25</PercentComplete>
      <ConstraintType>4</ConstraintType><ConstraintDate>2026-02-09T08:00:00</ConstraintDate>
      <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>1</Type><LinkLag>0</LinkLag></PredecessorLink>
    </Task>
  </Tasks>
  <Resources>
    <Resource><UID>1</UID><Name>Site engineer</Name><Type>1</Type></Resource>
  </Resources>
  <Assignments>
    <Assignment><UID>1</UID><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
  </Assignments>
</Project>`;
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

function check(results, name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function undoLeftovers(page) {
  for (let i = 0; i < 6; i++) {
    const undo = page.locator("[data-msp-undo]");
    if (!(await undo.count())) break;
    await undo.click();
    await page.getByText(/Undid import/i).waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
}

const xmlPath = path.join(os.tmpdir(), `pm-tu-${STAMP.replace(/\s+/g, "-")}.xml`);
fs.writeFileSync(xmlPath, sampleXml());

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: "dark",
  timezoneId: "America/Port_of_Spain",
});
await context.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
});
const page = await context.newPage();
const results = [];

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);
  await page.goto(`${BASE}/projects/${DEMO}/schedule`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByRole("heading", { name: /Schedule/ }).waitFor({ timeout: 20000 });
  check(results, "schedule page", true);
  await undoLeftovers(page);

  await page.getByRole("button", { name: "Import MS Project XML" }).click();
  const wizard = page.locator("[data-msp-wizard]");
  await wizard.waitFor({ timeout: 10000 });
  await wizard.locator('input[type="file"]').setInputFiles(xmlPath);
  await wizard.locator("[data-msp-mapping]").waitFor({ timeout: 15000 });
  check(results, "mapping step", (await wizard.getByText("PercentComplete").count()) > 0);

  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.locator("[data-msp-preview]").waitFor({ timeout: 10000 });
  check(
    results,
    "preview shows outline",
    (await wizard.getByText(`${STAMP} Mobilise`).count()) > 0
  );
  check(
    results,
    "unsupported listed",
    (await wizard.locator("[data-msp-unsupported]").getByText(/Work/i).count()) > 0
  );

  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.locator("[data-msp-summary]").waitFor({ timeout: 8000 });
  const ack = wizard.getByLabel("Acknowledge unsupported fields");
  if (await ack.count()) await ack.check();
  await wizard.locator("[data-msp-import-confirm]").click();
  await page.getByText(/Imported \d+ tasks/i).waitFor({ timeout: 20000 });

  const imported = page.getByRole("button", { name: `${STAMP} Mobilise` }).first();
  await imported.waitFor({ timeout: 20000 });
  check(results, "gantt shows imported task", (await imported.count()) > 0);

  await imported.click();
  const drawer = page.getByRole("dialog", { name: `${STAMP} Mobilise` });
  await drawer.waitFor({ timeout: 10000 });
  check(
    results,
    "drawer title editable",
    (await drawer.getByRole("button", { name: `${STAMP} Mobilise` }).count()) > 0
  );
  check(
    results,
    "drawer progress",
    (await drawer.getByLabel("Progress percent").inputValue()) === "100"
  );
  check(results, "drawer WBS", (await drawer.getByLabel("WBS code").inputValue()) === "1.1");
  check(
    results,
    "drawer cost",
    (await drawer.getByLabel("Schedule cost").inputValue()) === "12000"
  );

  await page.screenshot({ path: OUT, fullPage: false });
  check(results, "screenshot", fs.existsSync(OUT), OUT);

  await drawer.getByRole("button", { name: "Close" }).click();

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.locator("[data-msp-export]").click(),
  ]);
  check(results, "export xml", download.suggestedFilename().endsWith(".xml"));

  await page.locator("[data-msp-undo]").click();
  await page.getByText(/Undid import/i).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  check(
    results,
    "undo removes imported tasks",
    (await page.getByText(`${STAMP} Mobilise`).count()) === 0
  );
} catch (err) {
  check(results, "run", false, String(err));
  await page.screenshot({ path: OUT.replace(/\.png$/, "-error.png"), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  fs.unlinkSync(xmlPath);
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ ok: failed.length === 0, out: OUT, failed: failed.length, results }, null, 2));
process.exit(failed.length ? 1 : 0);
