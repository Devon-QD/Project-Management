/**
 * PM-151 QA: create (template) → list → custom blank (+ starter) → add tasks → delete.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-5).toUpperCase();

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())));
});
const page = await context.newPage();

const result = {
  ok: false,
  stamp,
  build: null,
  blankOption: false,
  templateCreate: { ok: false, id: null, name: null, code: null },
  listHasTemplate: false,
  portfolioHasTemplate: false,
  blankCreate: { ok: false, id: null, name: null, code: null, starterVisible: false },
  blankEmptyTasks: false,
  blankOverviewLabel: false,
  starterSeeded: false,
  addTaskDashboard: false,
  addTaskWbs: false,
  delete: {
    listHad: false,
    confirm: false,
    goneProjects: false,
    gonePortfolio: false,
  },
  errors: [],
};

async function login() {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    if (!("caches" in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  });
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  result.build = await page.evaluate(() =>
    document.querySelector("meta[name='pm-tu-build']")?.content ??
      document.body?.dataset?.build ??
      null
  );
}

async function pickTemplateByLabel(labelRe) {
  const radios = page.locator('input[name="template_id"]');
  const count = await radios.count();
  if (!count) throw new Error("no templates");
  for (let i = 0; i < count; i++) {
    const label = radios.nth(i).locator("xpath=ancestor::label[1]");
    const text = await label.innerText();
    if (labelRe.test(text)) {
      await radios.nth(i).check();
      return text;
    }
  }
  throw new Error(`template not found: ${labelRe}`);
}

try {
  await login();

  // --- Custom / blank option present ---
  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  const wizardText = await page.locator("form").innerText();
  result.blankOption = /Custom\s*\/\s*blank/i.test(wizardText);

  // --- Template create + list ---
  const tName = `QA Tpl ${stamp}`;
  const tCode = `QT${stamp.slice(0, 3)}`;
  result.templateCreate.name = tName;
  result.templateCreate.code = tCode;
  await pickTemplateByLabel(/Civil|Construction|Road|Building|Default|template/i);
  // Prefer first non-blank if the regex matched blank; re-pick explicitly non-blank
  {
    const radios = page.locator('input[name="template_id"]');
    const count = await radios.count();
    let picked = false;
    for (let i = 0; i < count; i++) {
      const label = radios.nth(i).locator("xpath=ancestor::label[1]");
      const text = await label.innerText();
      if (!/Custom\s*\/\s*blank/i.test(text)) {
        await radios.nth(i).check();
        picked = true;
        break;
      }
    }
    if (!picked) throw new Error("no non-blank template");
  }
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(tName);
  await page.getByLabel(/Code/).fill(tCode);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByRole("button", { name: /Create project/i }).click();
  await page.waitForURL(/\/projects\/[^/]+\/dashboard/, { timeout: 20000 });
  result.templateCreate.id =
    page.url().match(/\/projects\/([^/]+)\//)?.[1] ?? null;
  result.templateCreate.ok = Boolean(result.templateCreate.id);

  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  let projectsText = await page.locator("#main-content").innerText();
  result.listHasTemplate =
    projectsText.includes(tName) || projectsText.includes(tCode);

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  let portfolioText = await page.locator("#main-content").innerText();
  result.portfolioHasTemplate =
    portfolioText.includes(tName) || portfolioText.includes(tCode);

  // --- Custom blank create (no starter) → empty tasks → add on dashboard + WBS ---
  const bName = `QA Blank ${stamp}`;
  const bCode = `QB${stamp.slice(0, 3)}`;
  result.blankCreate.name = bName;
  result.blankCreate.code = bCode;
  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  await pickTemplateByLabel(/Custom\s*\/\s*blank/i);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(bName);
  await page.getByLabel(/Code/).fill(bCode);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  result.blankCreate.starterVisible =
    (await page.getByRole("heading", { name: /Starter tasks/i }).count()) > 0 ||
    (await page.getByText(/Starter tasks/i).count()) > 0;
  // Leave starter empty
  await page.getByRole("button", { name: /Create project/i }).click();
  await page.waitForURL(/\/projects\/[^/]+\/dashboard/, { timeout: 20000 });
  result.blankCreate.id =
    page.url().match(/\/projects\/([^/]+)\//)?.[1] ?? null;
  result.blankCreate.ok = Boolean(result.blankCreate.id);

  const dashText = await page.locator("#main-content").innerText();
  result.blankEmptyTasks =
    /No tasks yet|Start the WBS|Empty schedule|add the first/i.test(dashText) ||
    (await page.getByRole("button", { name: /^Add task$/i }).count()) > 0;

  await page.goto(`${BASE}/projects/${result.blankCreate.id}`, {
    waitUntil: "networkidle",
  });
  const overviewText = await page.locator("#main-content").innerText();
  result.blankOverviewLabel = /custom\s*\/\s*blank/i.test(overviewText);

  await page.goto(
    `${BASE}/projects/${result.blankCreate.id}/dashboard`,
    { waitUntil: "networkidle" }
  );
  const dashTask = `Dash task ${stamp}`;
  await page.getByLabel("New task title").fill(dashTask);
  await page.getByRole("button", { name: /^Add task$/i }).click();
  await page.waitForTimeout(800);
  result.addTaskDashboard = (
    await page.locator("#main-content").innerText()
  ).includes(dashTask);

  await page.goto(
    `${BASE}/projects/${result.blankCreate.id}/tasks`,
    { waitUntil: "networkidle" }
  );
  const wbsTask = `WBS task ${stamp}`;
  await page.getByLabel("New task title").fill(wbsTask);
  await page.getByRole("button", { name: /^Add task$/i }).click();
  await page.waitForTimeout(800);
  const wbsText = await page.locator("#main-content").innerText();
  result.addTaskWbs = wbsText.includes(wbsTask) && wbsText.includes(dashTask);

  // --- Blank with starter seeded ---
  const sName = `QA Start ${stamp}`;
  const sCode = `QS${stamp.slice(0, 3)}`;
  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  await pickTemplateByLabel(/Custom\s*\/\s*blank/i);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  await page.getByLabel("Project name").fill(sName);
  await page.getByLabel(/Code/).fill(sCode);
  await page.getByRole("button", { name: /^Continue$/i }).click();
  const starterTitle = `Starter ${stamp}`;
  await page.getByLabel(/Starter task 1/i).fill(starterTitle);
  await page.getByRole("button", { name: /Create project/i }).click();
  await page.waitForURL(/\/projects\/[^/]+\/dashboard/, { timeout: 20000 });
  const starterId = page.url().match(/\/projects\/([^/]+)\//)?.[1] ?? null;
  await page.goto(`${BASE}/projects/${starterId}/tasks`, {
    waitUntil: "networkidle",
  });
  result.starterSeeded = (
    await page.locator("#main-content").innerText()
  ).includes(starterTitle);

  // --- Delete blank project from list ⋮ menu ---
  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  const row = page.locator("tr", { hasText: bCode });
  await row.waitFor({ timeout: 10000 });
  const overflow = row.getByTestId("projects-row-menu");
  if ((await overflow.count()) !== 1) throw new Error("list overflow missing");
  await overflow.click();
  const listDelete = page.getByTestId("projects-row-delete");
  result.delete.listHad = (await listDelete.count()) > 0;
  if (!result.delete.listHad) throw new Error("list delete missing for blank");
  await listDelete.click();
  const confirm = page.getByRole("button", { name: /Delete project/i });
  await confirm.waitFor({ timeout: 5000 });
  result.delete.confirm = true;
  await confirm.click();
  await page.waitForURL(/\/projects\/?(\?|$)/, { timeout: 15000 });

  await page.goto(`${BASE}/projects`, { waitUntil: "networkidle" });
  projectsText = await page.locator("#main-content").innerText();
  result.delete.goneProjects =
    !projectsText.includes(bName) && !projectsText.includes(bCode);

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  portfolioText = await page.locator("#main-content").innerText();
  result.delete.gonePortfolio =
    !portfolioText.includes(bName) && !portfolioText.includes(bCode);

  result.ok = Boolean(
    result.blankOption &&
      result.templateCreate.ok &&
      result.listHasTemplate &&
      result.portfolioHasTemplate &&
      result.blankCreate.ok &&
      result.blankCreate.starterVisible &&
      result.blankEmptyTasks &&
      result.blankOverviewLabel &&
      result.addTaskDashboard &&
      result.addTaskWbs &&
      result.starterSeeded &&
      result.delete.listHad &&
      result.delete.confirm &&
      result.delete.goneProjects &&
      result.delete.gonePortfolio
  );
} catch (e) {
  result.errors.push(String(e?.stack || e));
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
