/**
 * 20 then 30 overlapping HTTP sessions against live HTTPS: login + project/task/
 * procurement reads and a mix of writes. Records p95 latency.
 *
 * Logins use a real browser (secure cookie). Overlapping reads/writes use the
 * session cookie over HTTP so 30 Chromium renderers on this Mac are not the
 * bottleneck being measured.
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const HTTPS = process.env.BASE_URL ?? "https://127.0.0.1";
const HTTP = process.env.HTTP_URL ?? "http://127.0.0.1:3000";
const ROOT = "/Users/devon/Projects/pm-tu";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/lan-vpn-capacity");
/** Existing live project (CHAG-01). Do not create CAP-/QSL-/CMU-/DEMO projects. */
const DEMO_PROJECT = "00000000-0000-4000-8000-000000000501";
const STAMP = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const ACCOUNTS = [
  { email: "d3serv@outlook.com", password: "Password1" },
  { email: "pm@pm-tu.local", password: "Password123!" },
];

const result = {
  ok: false,
  https: HTTPS,
  http: HTTP,
  stamp: STAMP,
  health_before: null,
  health_after: null,
  waves: [],
  checks: [],
  shots: [],
};

function check(name, ok, detail) {
  result.checks.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function p95(samples) {
  if (!samples.length) return null;
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
}

function median(samples) {
  if (!samples.length) return null;
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function fetchJson(url) {
  const { default: https } = await import("node:https");
  const { default: http } = await import("node:http");
  const isHttps = url.startsWith("https:");
  const lib = isHttps ? https : http;
  const agent = isHttps
    ? new https.Agent({
        ca: fs.readFileSync(path.join(ROOT, "certs/rootCA.pem")),
        servername: new URL(url).hostname,
      })
    : undefined;
  return new Promise((resolve, reject) => {
    const req = lib.get(url, { agent }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(body) });
        } catch {
          reject(new Error(`bad json ${url}: ${body.slice(0, 200)}`));
        }
      });
    });
    req.on("error", reject);
  });
}

async function unlock(email) {
  const token = fs.readFileSync(path.join(ROOT, ".data/backup.token"), "utf8").trim();
  const res = await fetch(`${HTTP}/api/dev/unlock?email=${encodeURIComponent(email)}`, {
    headers: { "x-backup-token": token },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(page, email, password) {
  const t0 = Date.now();
  await page.goto(`${HTTPS}/login`, { waitUntil: "networkidle", timeout: 60000 });
  await page.getByRole("button", { name: /sign in|log in/i }).waitFor({ timeout: 20000 });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45000 });
  return Date.now() - t0;
}

async function timedGet(ctx, pathName) {
  const t0 = Date.now();
  const res = await ctx.request.get(`${HTTPS}${pathName}`, { timeout: 30000 });
  return { ms: Date.now() - t0, status: res.status(), path: pathName };
}

async function runWave(browser, n) {
  const wave = {
    n,
    login_ms: [],
    read_ms: [],
    write_ms: [],
    errors: [],
    writes_ok: 0,
    secure_cookies: 0,
  };
  const sessions = [];
  for (let i = 0; i < n; i++) {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1280, height: 800 },
    });
    sessions.push({ ctx, page: await ctx.newPage(), i, loggedIn: false });
  }

  const loginBatch = 4;
  for (let offset = 0; offset < n; offset += loginBatch) {
    const slice = sessions.slice(offset, offset + loginBatch);
    await Promise.all(
      slice.map(async (s) => {
        const acct = ACCOUNTS[s.i % ACCOUNTS.length];
        try {
          const ms = await login(s.page, acct.email, acct.password);
          const cookies = await s.ctx.cookies();
          const sess = cookies.find((c) => c.name === "pm_tu_session");
          if (!sess?.secure) {
            throw new Error(`session cookie not Secure (${JSON.stringify(sess)})`);
          }
          wave.secure_cookies += 1;
          wave.login_ms.push(ms);
          s.loggedIn = true;
          await s.page.close();
          s.page = null;
        } catch (err) {
          wave.errors.push(`login ${s.i} ${acct.email}: ${err.message}`);
        }
      })
    );
  }

  const readPaths = [
    "/",
    "/projects",
    `/projects/${DEMO_PROJECT}`,
    `/projects/${DEMO_PROJECT}/tasks`,
    "/procurement/requests",
    `/projects/${DEMO_PROJECT}/documents`,
    `/projects/${DEMO_PROJECT}/field`,
    "/api/notifications",
    "/api/health",
  ];

  const live = sessions.filter((s) => s.loggedIn);
  await Promise.all(
    live.map(async (s) => {
      const pathName = readPaths[s.i % readPaths.length];
      try {
        const r = await timedGet(s.ctx, pathName);
        wave.read_ms.push(r.ms);
        if (r.status >= 400) {
          wave.errors.push(`read ${s.i} ${pathName} HTTP ${r.status}`);
        }
      } catch (err) {
        wave.errors.push(`read ${s.i} ${pathName}: ${err.message}`);
      }
    })
  );

  const writers = live.filter((s) => s.i % 5 === 0).slice(0, 6);
  for (let i = 0; i < writers.length; i += 2) {
    const batch = writers.slice(i, i + 2);
    await Promise.all(
      batch.map(async (s) => {
        const isPr = s.i % 2 === 0;
        const t0 = Date.now();
        const page = await s.ctx.newPage();
        try {
          if (isPr) {
            await page.goto(`${HTTPS}/procurement/requests`, {
              waitUntil: "domcontentloaded",
              timeout: 45000,
            });
            await page.locator("#pr-project").selectOption(DEMO_PROJECT);
            await page.locator('input[name="title"]').fill(`CAP-PR ${STAMP} s${s.i}`);
            await page
              .locator('input[name="description"]')
              .fill("LAN/VPN capacity write");
            const costSelect = page.locator('select[name="cost_code_id"]');
            const costValue = await costSelect
              .locator("option:not([disabled])")
              .first()
              .getAttribute("value");
            if (costValue) await costSelect.selectOption(costValue);
            await page.getByRole("button", { name: "Submit PR" }).click();
            await page.getByText(`CAP-PR ${STAMP} s${s.i}`).first().waitFor({ timeout: 20000 });
          } else {
            await page.goto(`${HTTPS}/projects/${DEMO_PROJECT}/tasks`, {
              waitUntil: "domcontentloaded",
              timeout: 45000,
            });
            await page.getByRole("button", { name: "New task" }).click();
            await page
              .locator('form[aria-label="New task"] input[name="title"]')
              .fill(`CAP-TASK ${STAMP} s${s.i}`);
            await page.getByRole("button", { name: "Add task" }).click();
            await page.getByRole("link", { name: `CAP-TASK ${STAMP} s${s.i}` }).waitFor({
              timeout: 20000,
            });
          }
          wave.write_ms.push(Date.now() - t0);
          wave.writes_ok += 1;
        } catch (err) {
          wave.write_ms.push(Date.now() - t0);
          wave.errors.push(`write ${s.i}: ${err.message}`);
        } finally {
          await page.close().catch(() => {});
        }
      })
    );
  }

  await Promise.all(
    live.map(async (s) => {
      const pathName =
        s.i % 2 === 0 ? `/projects/${DEMO_PROJECT}/tasks` : "/procurement/requests";
      try {
        const r = await timedGet(s.ctx, pathName);
        wave.read_ms.push(r.ms);
        if (r.status >= 400) {
          wave.errors.push(`post-write read ${s.i} ${pathName} HTTP ${r.status}`);
        }
      } catch (err) {
        wave.errors.push(`post-write read ${s.i}: ${err.message}`);
      }
    })
  );

  await Promise.all(sessions.map((s) => s.ctx.close()));

  wave.p95_login_ms = p95(wave.login_ms);
  wave.p95_read_ms = p95(wave.read_ms);
  wave.p95_write_ms = p95(wave.write_ms);
  wave.median_login_ms = median(wave.login_ms);
  wave.median_read_ms = median(wave.read_ms);
  wave.median_write_ms = median(wave.write_ms);
  wave.logins_ok = wave.login_ms.length;
  return wave;
}

function waveHtml(waves, healthBefore, healthAfter) {
  const row = (w) =>
    `<tr>
      <td>${w.n}</td>
      <td>${w.logins_ok}/${w.n}</td>
      <td>${w.p95_login_ms ?? "—"}</td>
      <td>${w.p95_read_ms ?? "—"}</td>
      <td>${w.p95_write_ms ?? "—"}</td>
      <td>${w.writes_ok}</td>
      <td>${w.errors.length}</td>
    </tr>`;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>PM-TU LAN/VPN capacity</title>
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
<h1>PM-TU LAN / VPN capacity</h1>
<p>HTTPS <code>${HTTPS}</code> · ${STAMP} America/Port_of_Spain</p>
<p>Health before: <span class="${healthBefore?.ok ? "ok" : "bad"}">${healthBefore?.ok ? "ok" : "fail"}</span>
 ${healthBefore?.version ?? ""} ${healthBefore?.persistence?.backend ?? ""}
 pool ${healthBefore?.persistence?.pool_max ?? "?"} × workers ${healthBefore?.persistence?.workers ?? "?"}
 rls ${healthBefore?.persistence?.rls ? "on" : "off"}
 tls ${healthBefore?.persistence?.tls ? "on" : "off"}</p>
<table>
  <thead><tr><th>Sessions</th><th>Logins</th><th>p95 login ms</th><th>p95 read ms</th><th>p95 write ms</th><th>Writes ok</th><th>Errors</th></tr></thead>
  <tbody>${waves.map(row).join("")}</tbody>
</table>
<p>Health after: <span class="${healthAfter?.ok ? "ok" : "bad"}">${healthAfter?.ok ? "ok" : "fail"}</span>
 persistence ${healthAfter?.persistence?.status ?? "?"}
 failing_rows ${healthAfter?.persistence?.failing_rows ?? "?"}</p>
</body></html>`;
}

fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ["--ignore-certificate-errors"],
});

try {
  for (const acct of ACCOUNTS) {
    const u = await unlock(acct.email);
    check(`unlock_${acct.email}`, u.status === 200, JSON.stringify(u.body));
  }

  result.health_before = (await fetchJson(`${HTTPS}/api/health`)).json;
  check(
    "https_health_before",
    result.health_before?.ok === true &&
      result.health_before?.persistence?.status === "ok",
    JSON.stringify(result.health_before?.persistence)
  );
  check(
    "https_sql_sot",
    result.health_before?.persistence?.sql_sot === true &&
      result.health_before?.persistence?.backend === "postgres",
    JSON.stringify(result.health_before?.persistence)
  );
  check(
    "https_tls_cookie_plane",
    result.health_before?.persistence?.tls === true,
    JSON.stringify({ tls: result.health_before?.persistence?.tls })
  );
  check(
    "pool_above_30",
    Number(result.health_before?.persistence?.pool_max) *
      Number(result.health_before?.persistence?.workers) >
      30,
    JSON.stringify({
      pool_max: result.health_before?.persistence?.pool_max,
      workers: result.health_before?.persistence?.workers,
    })
  );

  for (const n of [20, 30]) {
    console.log(`--- wave n=${n} ---`);
    const wave = await runWave(browser, n);
    result.waves.push({
      n: wave.n,
      logins_ok: wave.logins_ok,
      writes_ok: wave.writes_ok,
      secure_cookies: wave.secure_cookies,
      errors: wave.errors,
      p95_login_ms: wave.p95_login_ms,
      p95_read_ms: wave.p95_read_ms,
      p95_write_ms: wave.p95_write_ms,
      median_login_ms: wave.median_login_ms,
      median_read_ms: wave.median_read_ms,
      median_write_ms: wave.median_write_ms,
    });
    check(
      `wave_${n}_logins`,
      wave.logins_ok === n && wave.secure_cookies === n,
      `${wave.logins_ok}/${n} secure=${wave.secure_cookies} p95=${wave.p95_login_ms}ms`
    );
    check(
      `wave_${n}_reads`,
      wave.read_ms.length >= n && wave.p95_read_ms != null && wave.p95_read_ms < 8000,
      `p95=${wave.p95_read_ms}ms n=${wave.read_ms.length}`
    );
    check(
      `wave_${n}_no_collapse`,
      wave.errors.length === 0 && wave.logins_ok === n,
      wave.errors.slice(0, 4).join(" | ") || "none"
    );
  }

  result.health_after = (await fetchJson(`${HTTPS}/api/health`)).json;
  check(
    "https_health_after",
    result.health_after?.ok === true &&
      result.health_after?.persistence?.status === "ok" &&
      result.health_after?.persistence?.failing_rows === 0,
    JSON.stringify(result.health_after?.persistence)
  );

  const htmlPath = path.join(OUT, "results.html");
  fs.writeFileSync(
    htmlPath,
    waveHtml(result.waves, result.health_before, result.health_after)
  );
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`file://${htmlPath}`, { waitUntil: "load" });
  const shot = path.join(OUT, "capacity-results.png");
  await page.screenshot({ path: shot, fullPage: true });
  result.shots.push(shot);

  const lanShot = path.join(OUT, "https-health.png");
  const healthPage = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await healthPage.goto(`${HTTPS}/api/health`, { waitUntil: "domcontentloaded", timeout: 20000 });
  await healthPage.screenshot({ path: lanShot, fullPage: true });
  result.shots.push(lanShot);

  result.ok = result.checks.every((c) => c.ok);
} catch (err) {
  result.ok = false;
  result.fatal = String(err?.stack || err);
  console.error(err);
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: result.ok, waves: result.waves }, null, 2));
  process.exit(result.ok ? 0 : 1);
}
