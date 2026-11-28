/**
 * QA: My Work is the signed-in user's queue only.
 * No sample insert. Login: d3serv@outlook.com / Password1 (MFA off).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/my-work");

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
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

function inspectMyWork() {
  const root = document.querySelector("[data-testid='my-work-page']");
  const empty = document.querySelector("[data-testid='my-work-empty']");
  const everyone = [...document.querySelectorAll("a,button")].some((el) =>
    /show everyone's|only where the ball is in my court/i.test(
      el.textContent ?? ""
    )
  );
  const tasks = [...document.querySelectorAll("[data-assignee]")].map((el) => ({
    title: el.querySelector("a")?.textContent?.trim() ?? "",
    assignee: el.getAttribute("data-assignee") ?? "",
    bic: el.getAttribute("data-ball-in-court") ?? "",
    bicLabel: (el.textContent ?? "").includes("ball in court: You"),
  }));
  const kpis = {
    open: document.querySelector("[data-testid='my-work-kpi-open']")?.textContent,
    overdue: document.querySelector("[data-testid='my-work-kpi-overdue']")
      ?.textContent,
    dueSoon: document.querySelector("[data-testid='my-work-kpi-due-soon']")
      ?.textContent,
    approvals: document.querySelector("[data-testid='my-work-kpi-approvals']")
      ?.textContent,
    unread: document.querySelector("[data-testid='my-work-kpi-unread']")
      ?.textContent,
  };
  const nav = [...document.querySelectorAll("a")].map((a) => ({
    href: a.getAttribute("href"),
    text: (a.textContent ?? "").replace(/\s+/g, " ").trim(),
  }));
  return {
    path: location.pathname,
    heading: document.querySelector("h1, [data-slot='page-header'] h2, [data-slot='page-header']")
      ?.textContent,
    userId: root?.getAttribute("data-user-id") ?? null,
    userName: root?.getAttribute("data-user-name") ?? null,
    empty: Boolean(empty),
    emptyText: (empty?.textContent ?? "").replace(/\s+/g, " ").trim(),
    everyoneToggle: everyone,
    taskCount: tasks.length,
    tasks,
    foreignTasks: tasks.filter(
      (t) => t.assignee !== root?.getAttribute("data-user-id") &&
        t.bic !== root?.getAttribute("data-user-id")
    ),
    sections: {
      tasks: Boolean(document.querySelector("[data-testid='my-work-tasks']")),
      procurement: Boolean(
        document.querySelector("[data-testid='my-work-procurement']")
      ),
      field: Boolean(document.querySelector("[data-testid='my-work-field']")),
      notifications: Boolean(
        document.querySelector("[data-testid='my-work-notifications']")
      ),
    },
    kpis,
    hasAdminNav: nav.some((n) => n.href?.startsWith("/admin") || /admin|settings/i.test(n.text)),
    hasProcurementNav: nav.some((n) => n.href === "/procurement"),
  };
}

const result = {
  ok: false,
  health: null,
  d3serv: null,
  pm: null,
  adminPage: null,
  procurementPage: null,
  shots: {},
  errors: [],
};
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

try {
  fs.mkdirSync(OUT, { recursive: true });
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.health = health;

  await login(page, "d3serv@outlook.com", "Password1");
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    localStorage.setItem("theme", "dark");
  });

  await page.goto(`${BASE}/my-work`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("my-work-page").waitFor({ timeout: 15000 });
  const d3 = await page.evaluate(inspectMyWork);
  result.d3serv = d3;
  if (d3.everyoneToggle) throw new Error("everyone's toggle still on My Work");
  if (d3.foreignTasks.length) {
    throw new Error(
      `foreign tasks on My Work: ${JSON.stringify(d3.foreignTasks)}`
    );
  }
  if (!d3.userId) throw new Error("missing signed-in user id on My Work");
  if (d3.empty && d3.taskCount > 0) {
    throw new Error("empty state shown with tasks");
  }
  if (!d3.empty && d3.taskCount === 0 && !d3.sections.procurement && !d3.sections.field && !d3.sections.notifications) {
    throw new Error("non-empty My Work with no sections");
  }
  await page.screenshot({
    path: path.join(OUT, "d3serv-my-work.png"),
    fullPage: true,
  });
  result.shots.d3serv = path.join(OUT, "d3serv-my-work.png");

  await page.goto(`${BASE}/admin/users`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const adminPath = new URL(page.url()).pathname;
  result.adminPage = { path: adminPath, title: await page.title() };
  if (adminPath.startsWith("/login")) {
    throw new Error("admin/users redirected to login — should stay visible");
  }
  await page.screenshot({
    path: path.join(OUT, "d3serv-admin-users.png"),
    fullPage: false,
  });
  result.shots.admin = path.join(OUT, "d3serv-admin-users.png");

  await page.goto(`${BASE}/procurement`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  const procPath = new URL(page.url()).pathname;
  result.procurementPage = { path: procPath };
  if (procPath.startsWith("/login")) {
    throw new Error("procurement redirected to login");
  }
  await page.screenshot({
    path: path.join(OUT, "d3serv-procurement.png"),
    fullPage: false,
  });
  result.shots.procurement = path.join(OUT, "d3serv-procurement.png");

  const ctx2 = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  const pmPage = await ctx2.newPage();
  await login(pmPage, "pm@pm-tu.local", "Password123!");
  await pmPage.goto(`${BASE}/my-work`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await pmPage.getByTestId("my-work-page").waitFor({ timeout: 15000 });
  const pm = await pmPage.evaluate(inspectMyWork);
  result.pm = pm;
  if (pm.foreignTasks.length) {
    throw new Error(`PM foreign tasks: ${JSON.stringify(pm.foreignTasks)}`);
  }
  if (pm.everyoneToggle) throw new Error("PM everyone's toggle still present");
  await pmPage.screenshot({
    path: path.join(OUT, "pm-my-work.png"),
    fullPage: true,
  });
  result.shots.pm = path.join(OUT, "pm-my-work.png");
  await ctx2.close();

  result.ok = true;
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await page.screenshot({
      path: path.join(OUT, "error.png"),
      fullPage: false,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
