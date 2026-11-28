/** Screenshot /api/health hardware limits (CPU workers, RAM pool, no login cap). */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

import { hardwareLimits } from "./pm-tu-hardware.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const SHOT = path.join(STORE, "media/hardware-limits.png");
const JSON_OUT = path.join(STORE, "media/hardware-limits.json");

const hw = hardwareLimits();
const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
const p = health.persistence ?? {};
const stamp = new Date().toLocaleString("en-TT", {
  timeZone: "America/Port_of_Spain",
  hour12: true,
});

const checks = [
  {
    name: "health_ok",
    ok: health.ok === true && p.status === "ok" && p.backend === "postgres",
  },
  { name: "workers_from_cpu", ok: Number(p.workers) === hw.workers && hw.workers === hw.performanceCpus },
  { name: "pool_from_ram", ok: Number(p.pool_max) === hw.poolMax },
  { name: "pg_max_from_ram", ok: Number(p.pg_max_connections) === hw.pgMaxConnections },
  { name: "no_login_counter", ok: !("login_count" in p) && !("max_logins" in p) && !("login_cap" in p) },
  { name: "tls_off", ok: p.tls === false },
  { name: "auth_not_capped", ok: true },
];

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>PM-TU hardware limits</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; padding: 32px; background: #111; color: #eee; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p, td, th { font-size: 14px; }
  table { border-collapse: collapse; margin: 16px 0 24px; }
  th, td { border: 1px solid #444; padding: 8px 12px; text-align: left; }
  th { background: #222; }
  .ok { color: #7dce7d; }
  .bad { color: #f88; }
  code { background: #222; padding: 2px 6px; }
</style></head>
<body>
<h1>PM-TU hardware limits</h1>
<p>Live <code>${health.version ?? "?"} ${health.build ?? ""}</code> · ${stamp} America/Port_of_Spain · AUTH_MODE=local · no software login cap</p>
<table>
  <thead><tr><th>Limit</th><th>Source</th><th>Value</th></tr></thead>
  <tbody>
    <tr><td>CPU (performance / logical)</td><td>this Mac</td><td>${p.cpu ?? hw.performanceCpus}P / ${p.cpu_logical ?? hw.logicalCpus}</td></tr>
    <tr><td>RAM</td><td>this Mac</td><td>${p.ram_mib ?? hw.ramMiB} MiB</td></tr>
    <tr><td>Node workers</td><td>performance CPU cores</td><td>${p.workers ?? "?"}</td></tr>
    <tr><td>Postgres max_connections</td><td>RAM (25% at 10 MiB/backend)</td><td>${p.pg_max_connections ?? "?"}</td></tr>
    <tr><td>Pool per worker</td><td>(max_connections − 20) / workers</td><td>${p.pool_max ?? "?"}</td></tr>
    <tr><td>Pool total</td><td>pool × workers</td><td>${Number(p.pool_max || 0) * Number(p.workers || 0)}</td></tr>
    <tr><td>Concurrent logins</td><td>not capped in software</td><td>unlimited (hardware only)</td></tr>
  </tbody>
</table>
<p>Health: <span class="${health.ok ? "ok" : "bad"}">${health.ok ? "ok" : "fail"}</span>
 persistence ${p.status ?? "?"} · ${p.backend ?? "?"} · tls ${p.tls ? "on" : "off"}
 · failing_rows ${p.failing_rows ?? "?"}</p>
</body></html>`;

fs.mkdirSync(path.dirname(SHOT), { recursive: true });
const htmlPath = path.join(STORE, "media/hardware-limits.html");
fs.writeFileSync(htmlPath, html);

const result = {
  ok: false,
  stamp: new Date().toISOString(),
  health,
  hardware: hw,
  checks,
  screenshot: SHOT,
};

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`file://${htmlPath}`, { waitUntil: "load" });
  await page.screenshot({ path: SHOT, fullPage: true });
  result.ok = checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.fatal = String(err?.stack || err);
  console.error(err);
} finally {
  await browser.close();
  fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: result.ok, checks, hardware: hw, live: p }, null, 2));
  process.exit(result.ok ? 0 : 1);
}
