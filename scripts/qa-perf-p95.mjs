/**
 * Authenticated p95 for PM-TU hot routes. No sample rows.
 * node scripts/qa-perf-p95.mjs [label]
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const LABEL = process.argv[2] ?? "before";
const RUNS = Number(process.env.P95_RUNS ?? 21);
const AH = "34e582f6-1f21-4895-887a-ecfc18c5d590";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT_DIR = path.join(STORE, "media/perf-polish");
const ROUTES = [
  {
    key: "projects",
    path: "/projects",
    wait: '[data-testid="projects-list-row"], h1, [data-slot="page-header"]',
  },
  {
    key: "gantt371",
    path: `/projects/${AH}/schedule`,
    wait: '[data-testid="gantt-timeline"]',
  },
  { key: "masters", path: "/masters", wait: "h1, [data-slot=\"page-header\"]" },
  {
    key: "procurement",
    path: "/procurement",
    wait: '[data-testid="procurement-hub-cards"], h1, [data-slot="page-header"]',
  },
  {
    key: "myWork",
    path: "/my-work",
    wait: '[data-testid="my-work-page"]',
  },
];

function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1)
  );
  return sorted[i];
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    n: sorted.length,
    min: sorted[0] ?? null,
    median: pct(sorted, 0.5),
    p95: pct(sorted, 0.95),
    max: sorted[sorted.length - 1] ?? null,
    mean: sorted.length ? Math.round(sum / sorted.length) : null,
    samples: sorted,
  };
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
    await page.waitForTimeout(150);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

async function measureGoto(page, route) {
  const t0 = Date.now();
  const res = await page.goto(`${BASE}${route.path}`, {
    waitUntil: "domcontentloaded",
  });
  const ttfb = Date.now() - t0;
  await page.waitForSelector(route.wait, { timeout: 30000 });
  const ready = Date.now() - t0;
  return {
    status: res?.status() ?? null,
    ttfb,
    ready,
  };
}

const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
});
const page = await context.newPage();
await login(page);

const result = {
  label: LABEL,
  at: new Date().toISOString(),
  zone: "America/Port_of_Spain",
  health: {
    version: health.version,
    build: health.build,
    sql_sot: health.persistence?.sql_sot,
    backend: health.persistence?.backend,
    workers: health.persistence?.workers,
    pool_max: health.persistence?.pool_max,
  },
  runs: RUNS,
  routes: {},
};

fs.mkdirSync(OUT_DIR, { recursive: true });

for (const route of ROUTES) {
  const ttfbs = [];
  const readies = [];
  for (let i = 0; i < RUNS; i++) {
    const m = await measureGoto(page, route);
    if (i === 0) continue;
    ttfbs.push(m.ttfb);
    readies.push(m.ready);
  }
  result.routes[route.key] = {
    path: route.path,
    ttfb: summarize(ttfbs),
    ready: summarize(readies),
  };
  if (LABEL === "after") {
    await page.screenshot({
      path: path.join(OUT_DIR, `${route.key}.png`),
      fullPage: false,
    });
  }
}

await browser.close();
const outFile = path.join(OUT_DIR, `p95-${LABEL}.json`);
fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
console.log(`wrote ${outFile}`);
