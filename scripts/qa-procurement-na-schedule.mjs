/**
 * QA: procurement N/A maps to the matching schedule task as N/A,
 * skipped on Mark phase complete, and excluded from incomplete %.
 * Durations are calendar days. Login: d3serv@outlook.com / Password1.
 *
 * Live DB: do not insert QNA-* projects. Set PM_TU_ALLOW_SAMPLE_QA=1
 * only on a first-empty database.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const DATA_DIR = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const NAME = `QA N/A schedule ${stamp}`;
const CODE = `QNA-${stamp}`;
const PKG = `QA na pkg ${stamp}`;
if (process.env.PM_TU_ALLOW_SAMPLE_QA !== "1") {
  console.error(
    "Refusing to insert QNA-* on the live database. Feature QA must use an existing project. Set PM_TU_ALLOW_SAMPLE_QA=1 only on a first-empty DB."
  );
  process.exit(1);
}
const STORE_DIR = path.join(
  process.env.HOME ?? "",
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media"
);
const SHOT =
  process.env.PROCUREMENT_NA_SHOT ??
  path.join(STORE_DIR, "procurement-na-schedule.png");
const JSON_OUT =
  process.env.PROCUREMENT_NA_JSON ??
  path.join(STORE_DIR, "procurement-na-schedule.json");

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
  return page.locator(`[data-testid^="gantt-row-"][data-title="${title}"]`);
}

async function readGantt(page, title) {
  const row = ganttTask(page, title);
  await row.waitFor({ timeout: 20000 });
  return {
    title,
    progress: await row.getAttribute("data-progress"),
    status: await row.getAttribute("data-status"),
    dur: await row.locator('[data-testid^="gantt-dur-"]').innerText(),
    statusText: await row.locator("span.truncate").first().innerText().catch(() => ""),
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
  afterPhase: {},
  afterGantt: {},
  projectsPct: {},
  health: null,
  errors: [],
};

try {
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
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

  const openingKey = "d_opening";
  await page.locator('[data-testid="phase-panel-D"]').scrollIntoViewIfNeeded();
  await page
    .getByTestId(`step-form-${openingKey}`)
    .locator('select[name="status"]')
    .selectOption("done");
  await page.getByTestId(`save-step-${openingKey}`).click({ force: true });
  await page.waitForFunction(
    (key) =>
      document
        .querySelector(`[data-testid="step-row-${key}"]`)
        ?.getAttribute("data-status") === "done",
    openingKey,
    { timeout: 15000 }
  );

  const naKey = "c_addenda";
  await page.locator('[data-testid="phase-panel-C"]').scrollIntoViewIfNeeded();
  await page
    .getByTestId(`step-form-${naKey}`)
    .locator('select[name="status"]')
    .selectOption("na");
  await page.getByTestId(`save-step-${naKey}`).click({ force: true });
  await page.waitForFunction(
    (key) =>
      document
        .querySelector(`[data-testid="step-row-${key}"]`)
        ?.getAttribute("data-status") === "na",
    naKey,
    { timeout: 15000 }
  );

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
        ?.getAttribute("data-status") === "done" &&
      document
        .querySelector('[data-testid="step-row-c_addenda"]')
        ?.getAttribute("data-status") === "na"
    );
  }, null, { timeout: 30000 });
  result.afterPhase = {
    panel:
      (await page
        .getByTestId("phase-panel-C")
        .getAttribute("data-phase-complete")) === "true",
    issue: await page.getByTestId("step-row-c_issue").getAttribute("data-status"),
    tender: await page.getByTestId("step-row-c_tender").getAttribute("data-status"),
    addenda: await page
      .getByTestId("step-row-c_addenda")
      .getAttribute("data-status"),
    opening: await page
      .getByTestId("step-row-d_opening")
      .getAttribute("data-status"),
  };
  if (result.afterPhase.addenda !== "na") {
    throw new Error(`phase complete overwrote N/A: ${JSON.stringify(result.afterPhase)}`);
  }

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
    };
    const overall = Number(afterGantt.overall);
    if (
      afterGantt.addenda.status === "na" &&
      afterGantt.issue.status === "done" &&
      afterGantt.tender.status === "done" &&
      afterGantt.opening.status === "done" &&
      afterGantt.unrelated.status === "todo" &&
      afterGantt.unrelated.progress === "0" &&
      /^\d+d$/.test(afterGantt.addenda.dur.trim()) &&
      overall === 75
    ) {
      ganttErr = null;
      break;
    }
    ganttErr = `gantt N/A did not land: ${JSON.stringify(afterGantt)}`;
    await page.waitForTimeout(1200);
  }
  result.afterGantt = afterGantt;
  if (ganttErr) throw new Error(ganttErr);

  await ganttTask(page, "Clarifications / addenda").scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOT, fullPage: false });
  result.shots.gantt = SHOT;

  const row = page.locator(
    `[data-testid="projects-list-row"][data-project-code="${CODE}"]`
  );
  await gotoReady(page, `${BASE}/projects`, async () => {
    await row.waitFor({ timeout: 8000 });
  });
  const pctText = await row.getByTestId("projects-row-progress").innerText();
  result.projectsPct.after = pctText;
  if (!pctText.includes("75")) {
    throw new Error(`projects row % counted N/A as incomplete: ${pctText}`);
  }

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.health = health;
  result.ok =
    result.afterGantt.addenda.status === "na" &&
    result.afterPhase.addenda === "na" &&
    Number(result.afterGantt.overall) === 75;
} catch (err) {
  result.errors.push(String(err?.stack ?? err));
  const failShot = path.join(path.dirname(SHOT), "procurement-na-schedule-failure.png");
  await page.screenshot({ path: failShot, fullPage: true }).catch(() => {});
  result.shots.failure = failShot;
} finally {
  await browser.close();
}

fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
