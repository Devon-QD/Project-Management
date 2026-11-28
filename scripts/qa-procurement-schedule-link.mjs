/**
 * QA: Mark phase complete + per-item Done set matching schedule tasks
 * to 100% Done. Match by link / name / WBS. Gantt and project % update.
 * Durations are calendar days. Login: d3serv@outlook.com / Password1.
 *
 * Live DB: do not insert QSL- / CAP- / CMU- / DEMO projects. This script
 * used to create `QSL-*`; that is allowed only on a first-empty database
 * (`PM_TU_ALLOW_SAMPLE_QA=1`).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `QA schedule link ${stamp}`;
const CODE = `QSL-${stamp}`;
const PKG = `QA link pkg ${stamp}`;
if (process.env.PM_TU_ALLOW_SAMPLE_QA !== "1") {
  console.error(
    "Refusing to insert QSL-* on the live database. Feature QA must use an existing project. Set PM_TU_ALLOW_SAMPLE_QA=1 only on a first-empty DB."
  );
  process.exit(1);
}
const STORE_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/procurement-schedule-link"
);
const SHOT_DIR = process.env.SCHEDULE_LINK_SHOT_DIR ?? STORE_DIR;
const JSON_OUT =
  process.env.SCHEDULE_LINK_JSON ?? path.join(SHOT_DIR, "qa.json");

async function unlockD3serv() {
  const tokenPath = path.join(DATA_DIR, "backup.token");
  if (!fs.existsSync(tokenPath)) return { skipped: true };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  const res = await fetch(`${BASE}/api/dev/unlock?email=d3serv@outlook.com`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function expectEnabled(locator) {
  await locator.waitFor({ state: "visible", timeout: 10000 });
  await locator.evaluate((el) => {
    if (el instanceof HTMLButtonElement && el.disabled) {
      throw new Error("button is disabled");
    }
  });
}

async function gotoReady(page, url, ready) {
  let lastErr = null;
  for (let i = 0; i < 6; i++) {
    await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
    if (!page.url().includes("/login") && !(await page.getByText("Page not found").count())) {
      try {
        await ready();
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    await page.waitForTimeout(1200);
  }
  throw lastErr ?? new Error(`never ready: ${url}`);
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) =>
      u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

function ganttTask(page, title) {
  return page.locator(
    `[data-testid^="gantt-row-"][data-title="${title}"]`
  );
}

async function readGantt(page, title) {
  const row = ganttTask(page, title);
  await row.waitFor({ timeout: 20000 });
  return {
    title,
    progress: await row.getAttribute("data-progress"),
    status: await row.getAttribute("data-status"),
    dur: await row.locator('[data-testid^="gantt-dur-"]').innerText(),
  };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1100 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await page.addInitScript(() => {
  localStorage.setItem("pm-tu-theme", "dark");
  document.documentElement.classList.add("dark");
  document.documentElement.classList.remove("light");
});

const result = {
  ok: false,
  name: NAME,
  code: CODE,
  pkg: PKG,
  projectId: null,
  shots: {},
  beforeGantt: {},
  afterItem: {},
  afterPhase: {},
  afterGantt: {},
  projectsPct: {},
  health: null,
  errors: [],
};

try {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  result.unlock = await unlockD3serv();
  await loginAdmin(page);

  await page.goto(`${BASE}/projects/new`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByText("Custom / blank", { exact: true }).click();
  await page.locator("div.grid.gap-4:not(.hidden)").getByRole("button", { name: /^Continue$/i }).click();
  await page.locator("#name").fill(NAME);
  await page.locator("#code").fill(CODE);
  await page.locator("#start_date").fill("2026-01-09");
  await page.locator("div.grid.gap-4:not(.hidden)").getByRole("button", { name: /^Continue$/i }).click();

  const titles = [
    "Issue / advertise",
    "Tender period",
    "Clarifications / addenda",
    "Opening record",
    "Unrelated civil",
  ];
  for (let i = 0; i < titles.length; i++) {
    if (i > 0) {
      await page.getByRole("button", { name: /Add another task/i }).click();
    }
    await page.getByLabel(`Starter task ${i + 1}`).fill(titles[i]);
  }
  await page.getByRole("button", { name: /^New project$/i }).click();
  await page.waitForURL(/\/projects\/[^/]+\/dashboard/, { timeout: 30000 });
  result.projectId = page.url().match(/\/projects\/([^/]+)/)?.[1] ?? null;
  if (!result.projectId) throw new Error("no project id after create");
  await page.waitForTimeout(1500);

  await gotoReady(
    page,
    `${BASE}/projects/${result.projectId}/schedule`,
    async () => {
      await page.getByTestId("gantt-overall-progress").waitFor({ timeout: 8000 });
    }
  );
  result.beforeGantt = {
    overall: await page
      .getByTestId("gantt-overall-progress")
      .getAttribute("data-progress"),
    issue: await readGantt(page, "Issue / advertise"),
    tender: await readGantt(page, "Tender period"),
    addenda: await readGantt(page, "Clarifications / addenda"),
    opening: await readGantt(page, "Opening record"),
    unrelated: await readGantt(page, "Unrelated civil"),
  };
  if (
    result.beforeGantt.opening.progress !== "0" ||
    result.beforeGantt.issue.progress !== "0" ||
    !/^\d+d$/.test(result.beforeGantt.opening.dur.trim())
  ) {
    throw new Error(
      `gantt before not at 0% calendar days: ${JSON.stringify(result.beforeGantt)}`
    );
  }
  await ganttTask(page, "Opening record").scrollIntoViewIfNeeded();
  const beforeShot = path.join(SHOT_DIR, "gantt-before.png");
  await page.screenshot({ path: beforeShot, fullPage: false });
  result.shots.before = beforeShot;

  await gotoReady(page, `${BASE}/projects`, async () => {
    await page
      .locator(`[data-testid="projects-list-row"][data-project-code="${CODE}"]`)
      .waitFor({ timeout: 8000 });
  });
  const row = page.locator(
    `[data-testid="projects-list-row"][data-project-code="${CODE}"]`
  );
  await row.waitFor({ timeout: 5000 });
  result.projectsPct.before = await row
    .getByTestId("projects-row-progress")
    .innerText();
  const projectsBefore = path.join(SHOT_DIR, "projects-pct-before.png");
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: projectsBefore, fullPage: false });
  result.shots.projectsBefore = projectsBefore;

  await gotoReady(
    page,
    `${BASE}/projects/${result.projectId}/procurement`,
    async () => {
      await page.getByTestId("new-package").first().waitFor({ timeout: 8000 });
    }
  );
  async function createPackageOnce() {
    if (!(await page.getByTestId("create-package-form").count())) {
      await page.getByTestId("new-package").first().click();
      await page.getByTestId("create-package-form").waitFor({ timeout: 8000 });
    }
    await page.locator('input[name="title"]').fill(PKG);
    const createBtn = page.getByTestId("create-package");
    await expectEnabled(createBtn);
    const form = page.locator("form").filter({ has: createBtn });
    await form.evaluate((el) => {
      if (el instanceof HTMLFormElement) el.requestSubmit();
      else throw new Error("create form is not HTMLFormElement");
    });
  }
  await createPackageOnce();
  const pkgButton = page.getByRole("button", { name: PKG });
  try {
    await pkgButton.waitFor({ state: "visible", timeout: 20000 });
  } catch {
    await gotoReady(
      page,
      `${BASE}/projects/${result.projectId}/procurement`,
      async () => {
        await page.getByTestId("procurement-kpis").waitFor({ timeout: 8000 });
      }
    );
    if (!(await pkgButton.count())) {
      await createPackageOnce();
      await pkgButton.waitFor({ state: "visible", timeout: 20000 });
    }
  }
  await pkgButton.click();
  await page.getByRole("heading", { name: PKG }).waitFor({ timeout: 15000 });

  const itemKey = "d_opening";
  await page.locator('[data-testid="phase-panel-D"]').scrollIntoViewIfNeeded();
  await page
    .getByTestId(`step-form-${itemKey}`)
    .locator('select[name="status"]')
    .selectOption("done");
  await page.getByTestId(`save-step-${itemKey}`).click({ force: true });
  await page.waitForFunction(
    (key) =>
      document
        .querySelector(`[data-testid="step-row-${key}"]`)
        ?.getAttribute("data-status") === "done",
    itemKey,
    { timeout: 15000 }
  );
  result.afterItem.step =
    await page.getByTestId(`step-row-${itemKey}`).getAttribute("data-status");

  await page.locator('[data-testid="phase-panel-C"]').scrollIntoViewIfNeeded();
  const completeC = page.getByTestId("complete-phase-C");
  await completeC.getByText("Mark phase complete").waitFor({ timeout: 30000 });
  await expectEnabled(completeC);
  await completeC.click();
  await page.waitForFunction(() => {
    const panel = document.querySelector('[data-testid="phase-panel-C"]');
    return (
      panel?.getAttribute("data-phase-complete") === "true" &&
      document
        .querySelector('[data-testid="step-row-c_issue"]')
        ?.getAttribute("data-status") === "done"
    );
  }, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  result.afterPhase = {
    panel:
      (await page
        .getByTestId("phase-panel-C")
        .getAttribute("data-phase-complete")) === "true",
    issue: await page.getByTestId("step-row-c_issue").getAttribute("data-status"),
    opening: await page
      .getByTestId("step-row-d_opening")
      .getAttribute("data-status"),
  };
  const phaseShot = path.join(SHOT_DIR, "phase-complete.png");
  await page.locator('[data-testid="phase-panel-C"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: phaseShot, fullPage: false });
  result.shots.phase = phaseShot;

  let afterGantt = null;
  let ganttErr = null;
  for (let i = 0; i < 6; i++) {
    await gotoReady(
      page,
      `${BASE}/projects/${result.projectId}/schedule`,
      async () => {
        await page.getByTestId("gantt-overall-progress").waitFor({ timeout: 8000 });
      }
    );
    afterGantt = {
      overall: await page
        .getByTestId("gantt-overall-progress")
        .getAttribute("data-progress"),
      issue: await readGantt(page, "Issue / advertise"),
      tender: await readGantt(page, "Tender period"),
      addenda: await readGantt(page, "Clarifications / addenda"),
      opening: await readGantt(page, "Opening record"),
      unrelated: await readGantt(page, "Unrelated civil"),
      phaseC: await page
        .locator('[data-testid^="gantt-phase-"][data-title="Solicitation period"]')
        .getAttribute("data-progress"),
      phaseCStatus: await page
        .locator('[data-testid^="gantt-phase-"][data-title="Solicitation period"]')
        .getAttribute("data-status"),
    };
    if (
      afterGantt.opening.progress === "100" &&
      afterGantt.opening.status === "done" &&
      afterGantt.issue.progress === "100" &&
      afterGantt.tender.progress === "100" &&
      afterGantt.addenda.progress === "100" &&
      afterGantt.unrelated.progress === "0" &&
      afterGantt.unrelated.status === "todo" &&
      afterGantt.phaseC === "100" &&
      Number(afterGantt.overall) > Number(result.beforeGantt.overall)
    ) {
      ganttErr = null;
      break;
    }
    ganttErr = `gantt after did not update: ${JSON.stringify(afterGantt)}`;
    await page.waitForTimeout(1200);
  }
  result.afterGantt = afterGantt;
  if (ganttErr) throw new Error(ganttErr);
  await ganttTask(page, "Issue / advertise").scrollIntoViewIfNeeded();
  const ganttAfter = path.join(SHOT_DIR, "gantt-after.png");
  await page.screenshot({ path: ganttAfter, fullPage: false });
  result.shots.ganttAfter = ganttAfter;

  const nBefore = parseInt(result.projectsPct.before, 10);
  let nAfter = nBefore;
  let afterText = result.projectsPct.before;
  const afterRow = page.locator(
    `[data-testid="projects-list-row"][data-project-code="${CODE}"]`
  );
  for (let i = 0; i < 6; i++) {
    await gotoReady(page, `${BASE}/projects`, async () => {
      await afterRow.waitFor({ timeout: 8000 });
    });
    afterText = await afterRow.getByTestId("projects-row-progress").innerText();
    nAfter = parseInt(afterText, 10);
    if (afterText.includes("%") && nAfter > nBefore) break;
    await page.waitForTimeout(1200);
  }
  result.projectsPct.after = afterText;
  if (!afterText.includes("%") || !(nAfter > nBefore)) {
    throw new Error(
      `project % did not rise (${result.projectsPct.before} → ${afterText})`
    );
  }
  await afterRow.scrollIntoViewIfNeeded();
  const projectsAfter = path.join(SHOT_DIR, "projects-pct.png");
  await page.screenshot({ path: projectsAfter, fullPage: false });
  result.shots.projects = projectsAfter;

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.health = health;
  result.ok =
    result.afterGantt.opening.status === "done" &&
    result.afterGantt.issue.progress === "100" &&
    result.afterGantt.unrelated.progress === "0" &&
    nAfter > nBefore;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  const failShot = path.join(SHOT_DIR, "failure.png");
  await page.screenshot({ path: failShot, fullPage: true }).catch(() => {});
  result.shots.failure = failShot;
} finally {
  await browser.close();
}

fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
