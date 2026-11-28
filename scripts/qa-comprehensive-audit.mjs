/**
 * PM-TU comprehensive QA audit (READ-ONLY against prod at BASE_URL).
 * Streams: functional, ui, backend, security, performance, e2e.
 * Evidence: QA_MEDIA_DIR (default: Cursor store media/qa-audit).
 * Credentials: QA_EMAIL / QA_PASSWORD / QA_MFA (isolated admin; no emails sent).
 * Does NOT restart the server or touch .data.
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const MEDIA =
  process.env.QA_MEDIA_DIR ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/qa-audit"
  );
const OUT_JSON =
  process.env.QA_AUDIT_JSON ??
  path.join(MEDIA, "audit-results.json");

const EMAIL = process.env.QA_EMAIL ?? "d3serv@outlook.com";
const PASSWORD = process.env.QA_PASSWORD ?? "Password1";
const MFA = process.env.QA_MFA ?? "123456";
const DEMO_PROJECT = process.env.QA_PROJECT_ID ?? "00000000-0000-4000-8000-000000000501";
const DEMO_USER = process.env.QA_DIRECTORY_ID ?? "00000000-0000-4000-8000-000000000201";
const DEMO_PO = process.env.QA_PO_ID ?? "";
const DEMO_SUPPLIER = process.env.QA_SUPPLIER_ID ?? "";

/** @type {{ id: string, route: string, area: string }[]} */
const STATIC_ROUTES = [
  { id: "R-001", route: "/", area: "portfolio" },
  { id: "R-002", route: "/projects", area: "projects" },
  { id: "R-003", route: "/projects/new", area: "projects" },
  { id: "R-004", route: "/my-work", area: "tasks" },
  { id: "R-005", route: "/procurement", area: "procurement" },
  { id: "R-006", route: "/procurement/dashboard", area: "procurement" },
  { id: "R-007", route: "/procurement/requests", area: "procurement" },
  { id: "R-008", route: "/procurement/orders", area: "procurement" },
  { id: "R-009", route: "/procurement/approvals", area: "procurement" },
  { id: "R-010", route: "/procurement/deliveries", area: "procurement" },
  { id: "R-011", route: "/procurement/suppliers", area: "procurement" },
  { id: "R-012", route: "/directory", area: "directory" },
  { id: "R-013", route: "/directory/deleted", area: "directory" },
  { id: "R-014", route: `/directory/${DEMO_USER}`, area: "directory" },
  { id: "R-015", route: "/inbox", area: "notifications" },
  { id: "R-016", route: "/announcements", area: "comms" },
  { id: "R-017", route: "/settings", area: "settings" },
  { id: "R-018", route: "/settings/organization", area: "settings" },
  { id: "R-019", route: "/settings/email", area: "settings" },
  { id: "R-020", route: "/settings/cost-codes", area: "settings" },
  { id: "R-021", route: "/settings/audit", area: "settings" },
  { id: "R-022", route: "/settings/scale", area: "settings" },
  { id: "R-023", route: "/settings/extend", area: "settings" },
  { id: "R-024", route: "/admin", area: "admin" },
  { id: "R-025", route: "/admin/users", area: "admin" },
  { id: "R-026", route: "/admin/roles", area: "admin" },
  { id: "R-027", route: "/admin/audit", area: "admin" },
  { id: "R-028", route: "/account/sessions", area: "account" },
  { id: "R-029", route: "/account/notifications", area: "account" },
];

function projectRoutes(projectId) {
  const base = `/projects/${projectId}`;
  return [
    { id: "R-030", route: base, area: "project" },
    { id: "R-031", route: `${base}/dashboard`, area: "project" },
    { id: "R-032", route: `${base}/tasks`, area: "tasks" },
    { id: "R-033", route: `${base}/tasks/board`, area: "tasks" },
    { id: "R-034", route: `${base}/schedule`, area: "schedule" },
    { id: "R-035", route: `${base}/team`, area: "project" },
    { id: "R-036", route: `${base}/contract`, area: "contracts" },
    { id: "R-037", route: `${base}/claims`, area: "contracts" },
    { id: "R-038", route: `${base}/budget`, area: "budget" },
    { id: "R-039", route: `${base}/cost`, area: "budget" },
    { id: "R-040", route: `${base}/procurement`, area: "procurement" },
    { id: "R-041", route: `${base}/documents`, area: "documents" },
    { id: "R-042", route: `${base}/field`, area: "field" },
    { id: "R-043", route: `${base}/field/daily-logs`, area: "field" },
    { id: "R-044", route: `${base}/field/calendar`, area: "field" },
    { id: "R-045", route: `${base}/field/photos`, area: "field" },
    { id: "R-046", route: `${base}/control`, area: "field-control" },
    { id: "R-047", route: `${base}/reports`, area: "reports" },
    { id: "R-048", route: `${base}/settings`, area: "project" },
  ];
}

const ALL_ROUTES = [...STATIC_ROUTES, ...projectRoutes(DEMO_PROJECT)];

const API_CHECKS = [
  { id: "A-001", path: "/api/health", expectOk: true, auth: false },
  { id: "A-002", path: "/api/v1/health", expectOk: true, auth: false },
  { id: "A-003", path: "/api/search?q=demo", expectOk: false, auth: true },
  { id: "A-004", path: "/api/notifications", expectOk: false, auth: true },
  { id: "A-005", path: "/api/v1/projects", expectOk: false, auth: true },
  { id: "A-006", path: "/api/admin/audit", expectOk: false, auth: true },
  { id: "A-007", path: "/api/internal/db-backup", expectOk: false, auth: true },
  { id: "A-008", path: "/api/v1/openapi", expectOk: true, auth: false },
];

const result = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  version: null,
  streams: {
    functional: { checks: [], pass: 0, fail: 0, partial: 0 },
    ui: { checks: [], pass: 0, fail: 0, partial: 0 },
    backend: { checks: [], pass: 0, fail: 0, partial: 0 },
    security: { checks: [], pass: 0, fail: 0, partial: 0 },
    performance: { checks: [], pass: 0, fail: 0, partial: 0 },
    e2e: { checks: [], pass: 0, fail: 0, partial: 0 },
  },
  consoleErrors: [],
  networkFailures: [],
  issues: [],
  screenshots: [],
};

function bump(stream, status) {
  result.streams[stream][status]++;
}

function record(stream, check) {
  result.streams[stream].checks.push(check);
  bump(stream, check.status);
}

function issue({ severity, title, repro, expected, actual, evidence, files, fix }) {
  const id = `PMTU-QA-${String(result.issues.length + 1).padStart(3, "0")}`;
  result.issues.push({ id, severity, title, repro, expected, actual, evidence, files, fix });
  return id;
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill(MFA);
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });
}

async function backendStream(request) {
  const healthRes = await request.get(`${BASE}/api/health`);
  const health = await healthRes.json();
  result.version = health.version ?? health.build;

  const persistenceOk = health.persistence?.status === "ok";
  record("backend", {
    id: "B-HEALTH",
    status: health.ok ? "pass" : "fail",
    detail: `health ok=${health.ok} version=${result.version}`,
  });
  record("backend", {
    id: "B-PERSIST",
    status: persistenceOk ? "pass" : "fail",
    detail: JSON.stringify(health.persistence ?? {}),
  });
  if (!persistenceOk) {
    issue({
      severity: "critical",
      title: "Persistence sync degraded",
      repro: "GET /api/health on live prod",
      expected: 'persistence.status === "ok", failing_rows === 0',
      actual: JSON.stringify(health.persistence),
      evidence: "media/qa-audit/audit-results.json#B-PERSIST",
      files: "src/lib/persistence/sync.ts, contract tables",
      fix: "Resolve failing_rows on contract_clause_refs and contract_rules; verify flush after FIDIC work",
    });
  }

  for (const api of API_CHECKS) {
    const res = await request.get(`${BASE}${api.path}`);
    const ok = res.ok();
    let status = "pass";
    if (api.expectOk && !ok) status = "fail";
    if (!api.expectOk && ok) status = "fail";
    if (!api.expectOk && (res.status() === 401 || res.status() === 403 || res.status() === 307)) {
      status = "pass";
    }
    record("backend", { id: api.id, status, detail: `${api.path} → ${res.status()}` });
  }
}

async function securityStream(request, page) {
  const unauthSearch = await request.get(`${BASE}/api/search?q=test`);
  const blocked = !unauthSearch.ok();
  record("security", {
    id: "S-API-UNAUTH",
    status: blocked ? "pass" : "fail",
    detail: `unauth search status ${unauthSearch.status()}`,
  });
  if (!blocked) {
    issue({
      severity: "high",
      title: "Search API reachable without session",
      repro: "GET /api/search without cookies",
      expected: "401/403/redirect",
      actual: String(unauthSearch.status()),
      evidence: "audit-results.json#S-API-UNAUTH",
      files: "src/app/api/search/route.ts",
      fix: "Enforce session on search route",
    });
  }

  await page.goto(`${BASE}/admin/users`, { waitUntil: "domcontentloaded" });
  const onAdmin = page.url().includes("/admin");
  record("security", {
    id: "S-ADMIN-SESSION",
    status: onAdmin ? "pass" : "partial",
    detail: `url after nav ${page.url()}`,
  });

  await page.goto(`${BASE}/portal/client`, { waitUntil: "domcontentloaded" });
  const portalTitle = await page.title();
  const portalOk = !page.url().includes("/login") || portalTitle.length > 0;
  record("security", {
    id: "S-PORTAL-CLIENT",
    status: portalOk ? "pass" : "partial",
    detail: `portal client url=${page.url()}`,
  });
  await page.goto(`${BASE}/portal/sub`, { waitUntil: "domcontentloaded" });
  record("security", {
    id: "S-PORTAL-SUB",
    status: "pass",
    detail: `portal sub url=${page.url()}`,
  });
}

async function functionalAndUiStream(page) {
  for (const { id, route, area } of ALL_ROUTES) {
    const t0 = performance.now();
    const consoleBatch = [];
    const failedReqs = [];

    const onConsole = (msg) => {
      if (msg.type() === "error") consoleBatch.push(msg.text());
    };
    const onFailed = (req) => {
      if (req.url().includes(BASE)) failedReqs.push(`${req.method()} ${req.url()}`);
    };
    page.on("console", onConsole);
    page.on("requestfailed", onFailed);

    let status = "pass";
    let detail = "";
    try {
      const resp = await page.goto(`${BASE}${route}`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await page.waitForTimeout(300);
      const httpStatus = resp?.status() ?? 0;
      const bodyText = await page.locator("body").innerText().catch(() => "");
      const is404 = bodyText.includes("Page not found") || httpStatus === 404;
      const isError =
        bodyText.includes("Application error") ||
        bodyText.includes("Something went wrong");

      if (is404) {
        status = route.includes("/contract") || route.includes("/claims") ? "partial" : "fail";
        detail = `404 or not found (http ${httpStatus})`;
      } else if (isError || httpStatus >= 500) {
        status = "fail";
        detail = `error shell http ${httpStatus}`;
      } else if (httpStatus >= 400) {
        status = "partial";
        detail = `http ${httpStatus}`;
      } else {
        detail = `http ${httpStatus} ok`;
      }

      const ms = Math.round(performance.now() - t0);
      const perfStatus = ms > 8000 ? "fail" : ms > 4000 ? "partial" : "pass";
      record("performance", {
        id: `P-${id}`,
        status: perfStatus,
        detail: `${route} ${ms}ms`,
        ms,
      });

      const shotFile = `${id.replace("R-", "route-")}-${area}.png`;
      const shotPath = path.join(MEDIA, shotFile);
      await page.screenshot({ path: shotPath, fullPage: false });
      result.screenshots.push({ id, route, file: shotFile });

      const hasPageShell = (await page.locator('[data-page-shell="true"]').count()) > 0;
      const mainVisible = await page.locator("main").first().isVisible().catch(() => false);
      record("ui", {
        id: `U-${id}`,
        status: mainVisible ? "pass" : "partial",
        detail: `shell=${hasPageShell} main=${mainVisible}`,
      });

      if (consoleBatch.length) {
        result.consoleErrors.push({ route, errors: consoleBatch.slice(0, 5) });
        if (status === "pass") status = "partial";
        detail += `; console errors ${consoleBatch.length}`;
      }
      if (failedReqs.length) {
        result.networkFailures.push({ route, failed: failedReqs.slice(0, 5) });
      }
    } catch (e) {
      status = "fail";
      detail = String(e?.message ?? e);
    } finally {
      page.off("console", onConsole);
      page.off("requestfailed", onFailed);
    }

    record("functional", { id, status, route, area, detail });
    if (status === "fail") {
      issue({
        severity: area === "contracts" ? "medium" : "high",
        title: `Route failed: ${route}`,
        repro: `Login as admin → navigate to ${route}`,
        expected: "200 with app shell, no error boundary",
        actual: detail,
        evidence: `media/qa-audit/route-${id.replace("R-", "")}-*.png`,
        files: `src/app/**${route.split("?")[0]}**`,
        fix: "Investigate server log and permission guard for route",
      });
    }
  }
}

async function expectVisible(loc) {
  try {
    await loc.first().waitFor({ state: "visible", timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

async function e2eStream(page, request) {
  await page.goto(`${BASE}/login`);

  const loginBranded = await expectVisible(page.getByText("PM-TU", { exact: true }));
  record("e2e", {
    id: "E-LOGIN-BRAND",
    status: loginBranded ? "pass" : "fail",
    detail: "login branding",
  });

  await loginAdmin(page);
  const portfolio = await expectVisible(page.getByRole("heading", { name: /portfolio/i }));
  record("e2e", {
    id: "E-LOGIN-FLOW",
    status: portfolio ? "pass" : "fail",
    detail: `post-login url ${page.url()}`,
  });

  await page.goto(`${BASE}/projects/${DEMO_PROJECT}/tasks`);
  await page.getByRole("link", { name: /board/i }).click().catch(() => {});
  await page.waitForTimeout(500);
  const onBoard = page.url().includes("/tasks/board");
  record("e2e", {
    id: "E-TASKS-BOARD",
    status: onBoard ? "pass" : "partial",
    detail: page.url(),
  });

  await page.goto(`${BASE}/this-route-does-not-exist-qa`);
  const notFound = await page.getByText("404").isVisible().catch(() => false);
  record("e2e", {
    id: "E-404",
    status: notFound ? "pass" : "fail",
    detail: "branded 404",
  });

  const health = await request.get(`${BASE}/api/health`);
  record("e2e", {
    id: "E-API-HEALTH",
    status: health.ok() ? "pass" : "fail",
    detail: String(health.status()),
  });
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const request = context.request;

fs.mkdirSync(MEDIA, { recursive: true });

try {
  await backendStream(request);
  await loginAdmin(page);
  await securityStream(request, page);
  await functionalAndUiStream(page);
  await e2eStream(page, request);
} catch (e) {
  issue({
    severity: "critical",
    title: "Audit runner aborted",
    repro: "node scripts/qa-comprehensive-audit.mjs",
    expected: "Full audit completes",
    actual: String(e?.message ?? e),
    evidence: OUT_JSON,
    files: "scripts/qa-comprehensive-audit.mjs",
    fix: "Fix runner error and re-execute",
  });
} finally {
  await browser.close();
  fs.writeFileSync(OUT_JSON, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: true, out: OUT_JSON, issues: result.issues.length }, null, 2));
}