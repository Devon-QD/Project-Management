/**
 * PM-158 QA: field / reports / directory / inbox / announcements
 * Auth: pm@pm-tu.local / Password123!
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const base = "http://127.0.0.1:3000";
const DEMO = "00000000-0000-4000-8000-000000000501";
const outDir = "/tmp/pm158-qa-field-reports";
mkdirSync(outDir, { recursive: true });

const out = {
  when: new Date().toISOString(),
  zone: "America/Port_of_Spain",
  base,
  demoProjectId: DEMO,
  surfaces: {},
  bugs: [],
  ok: false,
};

async function broke(page) {
  return page
    .getByText(/Something broke|Application error|Unhandled Runtime Error/i)
    .first()
    .isVisible()
    .catch(() => false);
}

async function login(page) {
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.getByLabel("Email").fill("pm@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Portfolio" }).waitFor({ timeout: 20000 });
}

function track(page, bucket) {
  page.on("pageerror", (e) => bucket.pageErrors.push(String(e).slice(0, 400)));
  page.on("console", (m) => {
    if (m.type() === "error") bucket.consoleErrors.push(m.text().slice(0, 300));
  });
}

async function shot(page, name) {
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true }).catch(() => {});
  return path;
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const global = { pageErrors: [], consoleErrors: [] };
track(page, global);

try {
  await login(page);
} catch (e) {
  out.surfaces.login = { ok: false, err: String(e).slice(0, 400) };
  writeFileSync(join(outDir, "report.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  process.exit(1);
}

// Discover a non-demo project if present
let otherProjectId = null;
{
  await page.goto(`${base}/projects`, { waitUntil: "domcontentloaded" });
  const hrefs = await page.locator('a[href^="/projects/"]').evaluateAll((as) =>
    as
      .map((a) => a.getAttribute("href") || "")
      .map((h) => h.match(/\/projects\/([0-9a-f-]{36})/)?.[1])
      .filter(Boolean)
  );
  otherProjectId = hrefs.find((id) => id !== DEMO) ?? null;
  out.otherProjectId = otherProjectId;
}

async function checkSurface(key, fn) {
  const f = { ok: false, steps: [], pageErrors: [], consoleErrors: [], shot: null };
  const beforePE = global.pageErrors.length;
  const beforeCE = global.consoleErrors.length;
  try {
    await fn(f);
    f.pageErrors = global.pageErrors.slice(beforePE);
    f.consoleErrors = global.consoleErrors.slice(beforeCE);
    f.ok =
      f.steps.every((s) => s.ok !== false) &&
      f.pageErrors.length === 0 &&
      !f.consoleErrors.some((c) => /ChunkLoadError|Server Action/i.test(c));
  } catch (e) {
    f.steps.push({ s: "ex", ok: false, err: String(e).slice(0, 500) });
    f.ok = false;
  }
  out.surfaces[key] = f;
  return f;
}

// DIRECTORY
await checkSurface("directory", async (f) => {
  await page.goto(`${base}/directory`, { waitUntil: "networkidle", timeout: 20000 });
  f.steps.push({
    s: "load",
    ok: !(await broke(page)) && (await page.getByRole("heading", { name: "Directory" }).isVisible()),
    url: page.url(),
  });
  f.shot = await shot(page, "01-directory");
  const shell = await page.locator("[data-slot=page-shell]").count();
  f.steps.push({ s: "page_shell", ok: shell > 0, shell });

  const name = `QA Co ${Date.now().toString(36)}`;
  const nameInput = page.locator('input[name="name"]').first();
  if (await nameInput.isVisible().catch(() => false)) {
    await nameInput.fill(name);
    await page.locator('select[name="company_type"]').selectOption("client").catch(() => {});
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForTimeout(1200);
    const link = page.getByRole("link", { name });
    const visible = await link.isVisible().catch(() => false);
    f.steps.push({ s: "create_company", ok: visible, name });
    if (visible) {
      await link.click();
      await page.waitForURL(/\/directory\/[0-9a-f-]+/, { timeout: 15000 });
      f.steps.push({
        s: "company_detail",
        ok: !(await broke(page)) && (await page.getByRole("heading", { name }).isVisible()),
        url: page.url(),
      });
      f.shot = await shot(page, "02-directory-detail");
      const contactName = `Contact ${Date.now().toString(36)}`;
      const cn = page.locator('input[name="full_name"]').first();
      if (await cn.isVisible().catch(() => false)) {
        await cn.fill(contactName);
        await page.getByRole("button", { name: /Add contact|Create|Save/i }).first().click();
        await page.waitForTimeout(1000);
        const contactOk = await page.getByText(contactName).isVisible().catch(() => false);
        f.steps.push({ s: "create_contact", ok: contactOk, contactName });
      } else {
        f.steps.push({ s: "create_contact", ok: false, note: "no contact form" });
      }
    }
  } else {
    f.steps.push({ s: "create_company", ok: false, note: "no form (permission?)" });
  }
});

// INBOX
await checkSurface("inbox", async (f) => {
  await page.goto(`${base}/inbox`, { waitUntil: "networkidle", timeout: 20000 });
  f.steps.push({
    s: "load",
    ok: !(await broke(page)) && (await page.getByRole("heading", { name: "Inbox" }).isVisible()),
    url: page.url(),
  });
  f.shot = await shot(page, "03-inbox");
  const shell = await page.locator("[data-slot=page-shell]").count();
  f.steps.push({ s: "page_shell", ok: shell > 0, shell });
  const markAll = page.getByRole("button", { name: "Mark all read" });
  const markOne = page.getByRole("button", { name: "Mark read" }).first();
  if (await markOne.isVisible().catch(() => false)) {
    await markOne.click();
    await page.waitForTimeout(800);
    f.steps.push({ s: "mark_one", ok: !(await broke(page)) });
  } else {
    f.steps.push({ s: "mark_one", ok: true, note: "none unread or empty" });
  }
  if (await markAll.isVisible().catch(() => false)) {
    await markAll.click();
    await page.waitForTimeout(800);
    f.steps.push({ s: "mark_all", ok: !(await broke(page)) });
  }
});

// ANNOUNCEMENTS (PM — canManage false for post; digest may work)
await checkSurface("announcements_pm", async (f) => {
  await page.goto(`${base}/announcements`, { waitUntil: "networkidle", timeout: 20000 });
  f.steps.push({
    s: "load",
    ok:
      !(await broke(page)) &&
      (await page.getByRole("heading", { name: "Announcements" }).isVisible()),
    url: page.url(),
  });
  f.shot = await shot(page, "04-announcements-pm");
  const postForm = page.locator('input[name="title"]');
  f.steps.push({
    s: "post_form_hidden_for_pm",
    ok: !(await postForm.isVisible().catch(() => false)),
    note: "PM should not manage announcements",
  });
  const digest = page.getByRole("button", { name: /Send procurement digest/i });
  if (await digest.isVisible().catch(() => false)) {
    await digest.click();
    await page.waitForTimeout(1200);
    const msg = await page.getByText(/Digest queued/i).isVisible().catch(() => false);
    f.steps.push({ s: "digest", ok: msg || !(await broke(page)), msg });
  } else {
    f.steps.push({ s: "digest", ok: false, note: "button missing" });
  }
});

// FIELD hub + subpages on DEMO
for (const path of [
  ["field_hub", `/projects/${DEMO}/field`, "Field"],
  ["field_daily_logs", `/projects/${DEMO}/field/daily-logs`, "Daily logs"],
  ["field_photos", `/projects/${DEMO}/field/photos`, "Photos"],
  ["field_calendar", `/projects/${DEMO}/field/calendar`, "Calendar"],
]) {
  const [key, href, heading] = path;
  await checkSurface(key, async (f) => {
    await page.goto(`${base}${href}`, { waitUntil: "networkidle", timeout: 20000 });
    const h = await page.getByRole("heading", { name: new RegExp(heading, "i") }).first().isVisible().catch(() => false);
    f.steps.push({ s: "load", ok: !(await broke(page)) && h, url: page.url(), heading: h });
    f.shot = await shot(page, `05-${key}`);
    f.steps.push({
      s: "page_shell",
      ok: (await page.locator("[data-slot=page-shell]").count()) > 0,
    });
  });
}

// Daily log create on DEMO
await checkSurface("field_daily_log_create_demo", async (f) => {
  await page.goto(`${base}/projects/${DEMO}/field/daily-logs`, {
    waitUntil: "networkidle",
    timeout: 20000,
  });
  const summary = `QA log ${Date.now().toString(36)}`;
  await page.locator('input[name="summary"]').fill(summary);
  await page.getByRole("button", { name: "Save daily log" }).click();
  await page.waitForTimeout(1200);
  const visible = await page.getByText(summary).isVisible().catch(() => false);
  f.steps.push({ s: "create_visible", ok: visible, summary });
  await page.reload({ waitUntil: "networkidle" });
  const afterReload = await page.getByText(summary).isVisible().catch(() => false);
  f.steps.push({ s: "persist_reload", ok: afterReload, summary });
  f.shot = await shot(page, "06-daily-log-demo");
});

// Photo create on DEMO
await checkSurface("field_photo_create_demo", async (f) => {
  await page.goto(`${base}/projects/${DEMO}/field/photos`, {
    waitUntil: "networkidle",
    timeout: 20000,
  });
  const caption = `QA photo ${Date.now().toString(36)}`;
  await page.locator('input[name="caption"]').fill(caption);
  await page.getByRole("button", { name: "Capture photo" }).click();
  await page.waitForTimeout(1200);
  const visible = await page.getByText(caption).isVisible().catch(() => false);
  f.steps.push({ s: "create_visible", ok: visible, caption });
  await page.reload({ waitUntil: "networkidle" });
  f.steps.push({
    s: "persist_reload",
    ok: await page.getByText(caption).isVisible().catch(() => false),
    caption,
  });
  f.shot = await shot(page, "07-photo-demo");
});

// If another project exists: prove project_id bug (create associates to DEMO)
if (otherProjectId) {
  await checkSurface("field_daily_log_wrong_project_bug", async (f) => {
    await page.goto(`${base}/projects/${otherProjectId}/field/daily-logs`, {
      waitUntil: "networkidle",
      timeout: 20000,
    });
    const summary = `WrongPID ${Date.now().toString(36)}`;
    const form = page.locator('input[name="summary"]');
    if (!(await form.isVisible().catch(() => false))) {
      f.steps.push({ s: "form", ok: false, note: "no form on other project" });
      return;
    }
    await form.fill(summary);
    await page.getByRole("button", { name: "Save daily log" }).click();
    await page.waitForTimeout(1200);
    const onOther = await page.getByText(summary).isVisible().catch(() => false);
    // optimistic UI may show it even if stored under DEMO
    f.steps.push({ s: "optimistic_on_other", ok: true, note: onOther ? "shown" : "not shown", onOther });
    await page.reload({ waitUntil: "networkidle" });
    const persistOther = await page.getByText(summary).isVisible().catch(() => false);
    await page.goto(`${base}/projects/${DEMO}/field/daily-logs`, {
      waitUntil: "networkidle",
      timeout: 20000,
    });
    const onDemo = await page.getByText(summary).isVisible().catch(() => false);
    const bugConfirmed = !persistOther && onDemo;
    f.steps.push({
      s: "stored_under_demo_not_other",
      ok: true,
      persistOther,
      onDemo,
      bugConfirmed,
    });
    if (bugConfirmed) {
      out.bugs.push({
        id: "field-create-hardcodes-demo-project",
        severity: "high",
        detail:
          "createDailyLogAction/addPhotoAction hardcode DEMO_PROJECT_ID; creates from other project URLs land on demo project after reload",
      });
    }
    f.shot = await shot(page, "08-wrong-project-bug");
  });
}

// REPORTS
await checkSurface("reports", async (f) => {
  await page.goto(`${base}/projects/${DEMO}/reports`, {
    waitUntil: "networkidle",
    timeout: 20000,
  });
  f.steps.push({
    s: "load",
    ok: !(await broke(page)) && (await page.getByRole("heading", { name: "Reports" }).isVisible()),
    url: page.url(),
  });
  f.shot = await shot(page, "09-reports");
  for (const [label, btn] of [
    ["weekly", "Generate weekly progress"],
    ["fcr", "Field control register"],
    ["budget", "Budget summary"],
  ]) {
    await page.getByRole("button", { name: btn }).click();
    await page.waitForTimeout(1000);
    const iframe = page.locator('iframe[title="Report preview"]');
    f.steps.push({
      s: `gen_${label}`,
      ok: !(await broke(page)) && (await iframe.isVisible().catch(() => false)),
    });
  }
  const sched = page.getByRole("button", { name: "Schedule weekly email" });
  if (await sched.isVisible().catch(() => false)) {
    await sched.click();
    await page.waitForTimeout(1000);
    f.steps.push({
      s: "schedule",
      ok: await page.getByText(/Scheduled Monday/i).isVisible().catch(() => false),
    });
  }
  const runNow = page.getByRole("button", { name: "Run weekly now" });
  if (await runNow.isVisible().catch(() => false)) {
    await runNow.click();
    await page.waitForTimeout(1200);
    f.steps.push({
      s: "run_now",
      ok: await page.getByText(/Emailed/i).isVisible().catch(() => false),
    });
  }
});

// Admin announcements post (separate context)
{
  const f = { ok: false, steps: [], pageErrors: [], consoleErrors: [] };
  const aCtx = await browser.newContext();
  const aPage = await aCtx.newPage();
  track(aPage, f);
  try {
    await aPage.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
    await aPage.getByLabel("Email").fill("admin@pm-tu.local");
    await aPage.getByLabel("Password").fill("Password123!");
    await aPage.getByRole("button", { name: "Sign in" }).click();
    // MFA?
    const mfa = aPage.getByLabel(/code|MFA|authenticator/i).first();
    if (await mfa.isVisible({ timeout: 3000 }).catch(() => false)) {
      await mfa.fill("123456");
      await aPage.getByRole("button", { name: /Verify|Continue|Sign in/i }).click();
    }
    await aPage.waitForTimeout(1500);
    await aPage.goto(`${base}/announcements`, { waitUntil: "networkidle", timeout: 20000 });
    f.steps.push({
      s: "load",
      ok:
        !(await broke(aPage)) &&
        (await aPage.getByRole("heading", { name: "Announcements" }).isVisible()),
    });
    const title = `QA Ann ${Date.now().toString(36)}`;
    const titleInput = aPage.locator('input[name="title"]');
    if (await titleInput.isVisible().catch(() => false)) {
      await titleInput.fill(title);
      await aPage.locator('input[name="body"]').fill("QA body");
      await aPage.getByRole("button", { name: "Post announcement" }).click();
      await aPage.waitForTimeout(1200);
      const visible = await aPage.getByText(title).isVisible().catch(() => false);
      f.steps.push({ s: "post", ok: visible, title });
      await aPage.reload({ waitUntil: "networkidle" });
      f.steps.push({
        s: "persist",
        ok: await aPage.getByText(title).isVisible().catch(() => false),
      });
    } else {
      f.steps.push({ s: "post_form", ok: false, note: "Admin form missing — canManage/settings.manage?" });
      out.bugs.push({
        id: "announcements-admin-form-missing",
        severity: "medium",
        detail: "Admin could not see post form on /announcements",
      });
    }
    f.ok = f.steps.every((s) => s.ok !== false) && f.pageErrors.length === 0;
  } catch (e) {
    f.steps.push({ s: "ex", ok: false, err: String(e).slice(0, 400) });
    f.ok = false;
  }
  out.surfaces.announcements_admin = f;
  await aCtx.close();
}

out.ok = Object.values(out.surfaces).every((s) => s.ok);
out.bugs = out.bugs.concat(
  Object.entries(out.surfaces)
    .filter(([, s]) => !s.ok)
    .map(([k, s]) => ({
      id: `surface-fail:${k}`,
      severity: "medium",
      detail: s.steps.filter((x) => x.ok === false),
    }))
);

writeFileSync(join(outDir, "report.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await browser.close();
process.exit(out.ok && out.bugs.filter((b) => b.severity === "high").length === 0 ? 0 : 2);
