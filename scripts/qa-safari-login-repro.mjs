/** Reproduce Safari/WebKit HTTPS login vs Chromium. */
import fs from "node:fs";
import path from "node:path";

import { chromium, webkit } from "playwright";

const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/safari-login");
const EMAIL = "d3serv@outlook.com";
const PASSWORD = "Password1";
const URLS = ["https://127.0.0.1/login", "https://10.1.5.37/login"];

fs.mkdirSync(OUT, { recursive: true });

const result = { stamp: new Date().toISOString(), cases: [] };

function rec(c) {
  result.cases.push(c);
  console.log(JSON.stringify(c, null, 0));
}

async function probe(kind, launcher, url, ignoreHTTPSErrors) {
  const name = `${kind}-${ignoreHTTPSErrors ? "ignore" : "strict"}-${url.includes("10.1") ? "lan" : "loop"}`;
  const browser = await launcher.launch({ headless: true });
  const ctx = await browser.newContext({ ignoreHTTPSErrors, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const caseRec = {
    name,
    url,
    kind,
    ignoreHTTPSErrors,
    navError: null,
    finalUrl: null,
    title: null,
    console: [],
    failed: [],
    reqs: [],
    cookies: [],
    loginError: null,
    afterLoginUrl: null,
    hasSession: false,
    screenshot: null,
  };
  page.on("console", (m) => caseRec.console.push(`${m.type()}: ${m.text()}`.slice(0, 300)));
  page.on("requestfailed", (r) =>
    caseRec.failed.push({ url: r.url().slice(0, 180), err: r.failure()?.errorText })
  );
  page.on("request", (r) => {
    if (r.method() !== "GET" || r.url().includes("/login") || r.url().includes("next-action") || r.headers()["next-action"]) {
      caseRec.reqs.push({
        method: r.method(),
        url: r.url().slice(0, 180),
        origin: r.headers()["origin"] ?? null,
        contentType: r.headers()["content-type"] ?? null,
        nextAction: Boolean(r.headers()["next-action"]),
      });
    }
  });
  page.on("response", async (r) => {
    if (r.url().includes("/login") || r.request().headers()["next-action"]) {
      const headers = r.headers();
      caseRec.reqs.push({
        kind: "resp",
        status: r.status(),
        url: r.url().slice(0, 180),
        setCookie: headers["set-cookie"] ?? null,
        clearSite: headers["clear-site-data"] ?? null,
        hsts: headers["strict-transport-security"] ?? null,
        origin: r.request().headers()["origin"] ?? null,
      });
    }
  });
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
  } catch (e) {
    caseRec.navError = String(e.message || e).slice(0, 400);
  }
  caseRec.finalUrl = page.url();
  try {
    caseRec.title = await page.title();
  } catch {
    caseRec.title = null;
  }
  const shot1 = path.join(OUT, `${name}-load.png`);
  try {
    await page.screenshot({ path: shot1, fullPage: true });
    caseRec.screenshot = shot1;
  } catch (e) {
    caseRec.screenshot = String(e.message || e).slice(0, 200);
  }
  if (!caseRec.navError) {
    try {
      await page.getByLabel("Email").fill(EMAIL);
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: /sign in|log in/i }).click();
      await page.waitForURL((u) => !u.pathname.startsWith("/login") || u.pathname.includes("/mfa"), {
        timeout: 20000,
      });
    } catch (e) {
      caseRec.loginError = String(e.message || e).slice(0, 400);
      const alert = page.getByRole("alert");
      if (await alert.count()) {
        caseRec.loginError = `alert: ${(await alert.first().textContent()) ?? ""} | ${caseRec.loginError}`;
      }
    }
    caseRec.afterLoginUrl = page.url();
    const cookies = await ctx.cookies();
    caseRec.cookies = cookies.map((c) => ({
      name: c.name,
      domain: c.domain,
      secure: c.secure,
      sameSite: c.sameSite,
      httpOnly: c.httpOnly,
    }));
    caseRec.hasSession = cookies.some((c) => c.name === "pm_tu_session");
    const shot2 = path.join(OUT, `${name}-after.png`);
    try {
      await page.screenshot({ path: shot2, fullPage: true });
      caseRec.screenshotAfter = shot2;
    } catch {
      /* ignore */
    }
  }
  await browser.close();
  rec(caseRec);
}

for (const url of URLS) {
  await probe("chromium", chromium, url, true);
  await probe("webkit", webkit, url, true);
  await probe("webkit", webkit, url, false);
}

fs.writeFileSync(path.join(OUT, "repro.json"), JSON.stringify(result, null, 2));
console.log("wrote", path.join(OUT, "repro.json"));
