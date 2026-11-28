/**
 * Live Phase 4: interface links between member projects.
 * No sample insert. d3serv@outlook.com / Password1 (MFA off).
 *   node scripts/qa-interface-links.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/interface-links");
const ADVENTURE = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const CHAG = "00000000-0000-4000-8000-000000000501";

const result = {
  ok: false,
  health: null,
  version: null,
  master: {},
  link: {},
  overlay: {},
  dates: {},
  cycle: {},
  report: {},
  shots: {},
  urls: {},
  errors: [],
};

function check(name, cond, detail) {
  if (!cond) throw new Error(`${name}${detail ? `: ${detail}` : ""}`);
}

function main(page) {
  return page.locator("#main-content");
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

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  result.shots[name] = file;
}

async function waitGantt(page, variant) {
  const root = main(page).locator(`[data-gantt-variant='${variant}']`);
  await root.waitFor({ timeout: 60000 });
  return root;
}

async function expandAll(page) {
  const btn = main(page).getByRole("button", { name: "Expand all" });
  if (await btn.count()) await btn.click();
  await page.waitForTimeout(500);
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
  result.version = result.health?.version ?? null;

  await login(page);
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await page.goto(`${BASE}/masters`, { waitUntil: "domcontentloaded" });
  await main(page).waitFor({ timeout: 30000 });
  const masterHrefs = await page.$$eval('a[href^="/masters/"]', (els) =>
    [...new Set(els.map((a) => a.getAttribute("href") || ""))].filter(
      (h) => h && !h.endsWith("/new") && !h.endsWith("/edit")
    )
  );
  check("masters listed", masterHrefs.length > 0, String(masterHrefs.length));

  let masterId = null;
  let memberCount = 0;
  for (const href of masterHrefs) {
    const id = href.split("/")[2];
    await page.goto(`${BASE}/masters/${id}`, { waitUntil: "domcontentloaded" });
    await waitGantt(page, "master");
    const picker = page.getByTestId("interface-pred-project");
    if (!(await picker.count())) continue;
    const n = await picker.locator("option").count();
    if (n >= 2) {
      masterId = id;
      memberCount = n;
      break;
    }
  }

  if (!masterId) {
    masterId = masterHrefs[0].split("/")[2];
    result.urls.edit = `${BASE}/masters/${masterId}/edit`;
    await page.goto(result.urls.edit, { waitUntil: "domcontentloaded" });
    await page.getByTestId("master-form").waitFor({ timeout: 20000 });
    const chagBox = page.getByTestId(`master-project-${CHAG}`);
    const advBox = page.getByTestId(`master-project-${ADVENTURE}`);
    if (await chagBox.count()) await chagBox.check();
    if (await advBox.count()) await advBox.check();
    await page.getByTestId("master-save").click();
    await page.waitForURL(new RegExp(`/masters/${masterId}`), { timeout: 20000 });
    memberCount = 2;
  }

  result.master.id = masterId;
  result.master.members = memberCount;
  result.urls.master = `${BASE}/masters/${masterId}`;
  await page.goto(result.urls.master, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "master");
  await main(page).getByTestId("interface-links-panel").waitFor({ timeout: 20000 });
  await shot(page, "master-gantt");

  const predProject = page.getByTestId("interface-pred-project");
  const succProject = page.getByTestId("interface-succ-project");
  await predProject.waitFor({ timeout: 10000 });
  const predProjects = await predProject.locator("option").evaluateAll((opts) =>
    opts.map((o) => o.value).filter(Boolean)
  );
  check("two member projects", predProjects.length >= 2, predProjects.join(","));
  await predProject.selectOption(predProjects[0]);
  await succProject.selectOption(predProjects[1]);
  result.link.predProjectId = predProjects[0];
  result.link.succProjectId = predProjects[1];
  await page.waitForTimeout(300);

  async function firstTask(selectTestId) {
    const sel = page.getByTestId(selectTestId);
    await sel.waitFor({ timeout: 10000 });
    const values = await sel.locator("option").evaluateAll((opts) =>
      opts
        .map((o) => ({ value: o.value, label: o.textContent || "" }))
        .filter((o) => o.value)
    );
    check(`${selectTestId} has tasks`, values.length > 0);
    return values[0];
  }

  const pred = await firstTask("interface-pred-task");
  const succ = await firstTask("interface-succ-task");
  await page.getByTestId("interface-pred-task").selectOption(pred.value);
  await page.getByTestId("interface-succ-task").selectOption(succ.value);
  await page.getByTestId("interface-type").selectOption("FS");
  await page.getByTestId("interface-lag").fill("2");
  await shot(page, "add-form");
  await page.getByTestId("interface-add").click();

  const err = page.getByTestId("interface-error");
  const list = page.getByTestId("interface-links-list");
  const added = Date.now() + 15000;
  let linkText = "";
  while (Date.now() < added) {
    if (await err.count()) {
      const msg = (await err.innerText()).trim();
      throw new Error(`add interface failed: ${msg}`);
    }
    if (await list.count()) {
      linkText = (await list.innerText()).replace(/\s+/g, " ").trim();
      if (/FS\+\d+d/.test(linkText)) break;
    }
    await page.waitForTimeout(200);
  }
  check("list has FS+lag", /FS\+\d+d/.test(linkText), linkText);
  result.link.label = (linkText.match(/FS\+\d+d/) || ["FS"])[0];
  result.link.pred = pred.label.trim();
  result.link.succ = succ.label.trim();
  result.link.predId = pred.value;
  result.link.succId = succ.value;
  const kpi = await page.getByTestId("gantt-interfaces").getAttribute("data-count");
  check("kpi >= 1", Number(kpi) >= 1, kpi);
  await shot(page, "link-listed");

  await expandAll(page);
  const predRow = main(page).getByTestId(`gantt-row-${pred.value}`);
  const succRow = main(page).getByTestId(`gantt-row-${succ.value}`);
  await succRow.waitFor({ timeout: 20000 });
  if (await predRow.count()) {
    await predRow.scrollIntoViewIfNeeded();
    const predTitle = predRow.getByRole("button").first();
    if (await predTitle.count()) await predTitle.click();
  }
  await succRow.scrollIntoViewIfNeeded();
  result.dates.masterRow = (await succRow.innerText()).replace(/\s+/g, " ").trim();
  const succTitle = succRow.getByRole("button").first();
  await succTitle.click();
  const selectedDeadline = Date.now() + 5000;
  while (Date.now() < selectedDeadline) {
    if ((await succRow.getAttribute("data-gantt-selected")) === "true") break;
    await succTitle.click();
    await page.waitForTimeout(200);
  }
  check(
    "succ selected",
    (await succRow.getAttribute("data-gantt-selected")) === "true"
  );
  let overlay = page.getByTestId(`gantt-cpm-overlay-${succ.value}`);
  if (!(await overlay.count())) {
    await page.getByTestId("interface-lag").fill("365");
    await page.getByTestId("interface-pred-task").selectOption(pred.value);
    await page.getByTestId("interface-succ-task").selectOption(succ.value);
    await page.getByTestId("interface-add").click();
    await page.waitForTimeout(800);
    await expandAll(page);
    await succRow.waitFor({ timeout: 20000 });
    await succTitle.click();
    overlay = page.getByTestId(`gantt-cpm-overlay-${succ.value}`);
    result.overlay.usedLag365 = true;
  }
  result.overlay.visible = (await overlay.count()) > 0;
  const ifacePath = page.locator("svg path[data-interface='true']");
  result.overlay.arrow = (await ifacePath.count()) > 0;
  check("selected interface arrow", result.overlay.arrow);
  if (await overlay.count()) {
    await overlay.first().scrollIntoViewIfNeeded();
  }
  await shot(page, "gantt-overlay");

  const cycleType = page.getByTestId("interface-type");
  if (await cycleType.count()) {
    await predProject.selectOption(predProjects[1]);
    await succProject.selectOption(predProjects[0]);
    await page.waitForTimeout(300);
    const backPred = await firstTask("interface-pred-task");
    const backSucc = await firstTask("interface-succ-task");
    await page.getByTestId("interface-pred-task").selectOption(backPred.value);
    await page.getByTestId("interface-succ-task").selectOption(backSucc.value);
    await page.getByTestId("interface-add").click();
    await err.waitFor({ timeout: 10000 });
    const cycleMsg = (await err.innerText()).trim();
    result.cycle.message = cycleMsg;
    check("cycle named", /Circular interface/i.test(cycleMsg), cycleMsg);
    await shot(page, "cycle-refused");
  }

  const projId = result.link.succProjectId;
  check("successor project id", Boolean(projId));
  result.urls.projectSchedule = `${BASE}/projects/${projId}/schedule`;
  await page.goto(result.urls.projectSchedule, { waitUntil: "domcontentloaded" });
  await waitGantt(page, "schedule");
  await expandAll(page);
  const projRow = page.getByTestId(`gantt-row-${succ.value}`).first();
  if (await projRow.count()) {
    await projRow.scrollIntoViewIfNeeded();
    result.dates.projectRow = (await projRow.innerText()).replace(/\s+/g, " ").trim();
    check(
      "stored dates 25 Nov–2 Dec",
      /25 Nov/.test(result.dates.projectRow) && /02 Dec|2 Dec/.test(result.dates.projectRow),
      result.dates.projectRow
    );
  }
  await shot(page, "project-schedule-unchanged");

  result.urls.report = `${BASE}/projects/${projId}/reports`;
  await page.goto(result.urls.report, { waitUntil: "domcontentloaded" });
  const generate = page.locator("[data-generate-report]").first();
  await generate.waitFor({ timeout: 20000 });
  await generate.click();
  await page.waitForURL(/run=/, { timeout: 90000 });
  result.urls.report = page.url();
  const reportDeadline = Date.now() + 60000;
  let block = page.getByTestId("report-interfaces");
  while (Date.now() < reportDeadline) {
    const pending = page.getByTestId("report-run-pending");
    if (await pending.count()) {
      await page.waitForTimeout(600);
      continue;
    }
    if (await block.count()) break;
    await page.waitForTimeout(800);
    await page.reload({ waitUntil: "domcontentloaded" });
    block = page.getByTestId("report-interfaces");
  }
  check("report interfaces block", (await block.count()) >= 1);
  const reportText = (await block.first().innerText()) || "";
  check("report lists interface", /FS\+\d+d/.test(reportText) && /Mobilisation/.test(reportText), reportText);
  result.report.text = reportText.replace(/\s+/g, " ").trim().slice(0, 400);
  await block.first().scrollIntoViewIfNeeded();
  await shot(page, "report-interfaces");

  if (result.overlay.usedLag365) {
    await page.goto(result.urls.master, { waitUntil: "domcontentloaded" });
    await waitGantt(page, "master");
    await page.getByTestId("interface-pred-project").first().selectOption(predProjects[0]);
    await page.getByTestId("interface-succ-project").first().selectOption(predProjects[1]);
    await page.waitForTimeout(300);
    await page.getByTestId("interface-pred-task").first().selectOption(pred.value);
    await page.getByTestId("interface-succ-task").first().selectOption(succ.value);
    await page.getByTestId("interface-type").first().selectOption("FS");
    await page.getByTestId("interface-lag").first().fill("2");
    await page.getByTestId("interface-add").first().click();
    await page.waitForTimeout(600);
  }

  result.ok = true;
} catch (err) {
  result.ok = false;
  result.errors.push(String(err?.stack || err));
  try {
    await shot(page, "error");
  } catch {
    /* ignore */
  }
} finally {
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  await browser.close();
  if (!result.ok) {
    console.error(JSON.stringify(result, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(result, null, 2));
}
