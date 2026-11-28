/**
 * QA: one compact project header row (code + name / section).
 * No sample insert. Login: d3serv@outlook.com / Password1 (MFA off).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/project-header");
const CHAG = "00000000-0000-4000-8000-000000000501";
const PRJ003 = "19265c93-b88d-402f-8837-986c93d5bc04";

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

function inspectHeader() {
  const header = document.querySelector(
    "[data-slot='project-workspace-header']"
  );
  const h1s = [...document.querySelectorAll("h1")].map((el) => {
    const cs = getComputedStyle(el);
    return {
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      tag: el.tagName,
    };
  });
  const giantH1 = h1s.filter((h) => parseFloat(h.fontSize) >= 28);
  const shoutyH2 = [...document.querySelectorAll("h2")].filter((el) => {
    const t = (el.textContent ?? "").trim();
    if (!/^(Procurement|Overview|Schedule|Dashboard)$/i.test(t)) return false;
    return parseFloat(getComputedStyle(el).fontSize) >= 24;
  });
  return {
    path: location.pathname,
    headerText: (header?.textContent ?? "").replace(/\s+/g, " ").trim(),
    code:
      document.querySelector("[data-slot='project-code']")?.textContent?.trim() ??
      null,
    name:
      document
        .querySelector("[data-slot='page-header-name']")
        ?.textContent?.trim() ?? null,
    section:
      document
        .querySelector("[data-slot='project-section']")
        ?.textContent?.trim() ?? null,
    h1Count: h1s.length,
    h1s,
    giantH1,
    shoutyDupes: shoutyH2.map((el) => (el.textContent ?? "").trim()),
    tabs: [...document.querySelectorAll("[data-testid^='project-tab-']")].map(
      (el) => el.getAttribute("data-testid")
    ),
    squareBack: (() => {
      const back = document.querySelector(".pm-crumb-back");
      return back ? getComputedStyle(back).borderRadius : null;
    })(),
  };
}

const result = { ok: false, health: null, pages: {}, shots: {}, errors: [] };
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

  const pages = [
    {
      key: "prj003-procurement",
      url: `${BASE}/projects/${PRJ003}/procurement`,
      expectCode: "PRJ-003",
      expectName: "Mobile Repair Business",
      expectSection: "Procurement",
      ready: "new-package",
      shot: "prj-003-procurement.png",
    },
    {
      key: "chag-procurement",
      url: `${BASE}/projects/${CHAG}/procurement`,
      expectCode: "CHAG-01",
      expectName: "Chaguaramas Jetty Upgrade",
      expectSection: "Procurement",
      ready: "new-package",
      shot: "chag-01-procurement.png",
    },
    {
      key: "prj003-schedule",
      url: `${BASE}/projects/${PRJ003}/schedule`,
      expectCode: "PRJ-003",
      expectName: "Mobile Repair Business",
      expectSection: "Schedule",
      readyText: "Schedule · Gantt",
      shot: "prj-003-schedule.png",
    },
    {
      key: "prj003-overview",
      url: `${BASE}/projects/${PRJ003}`,
      expectCode: "PRJ-003",
      expectName: "Mobile Repair Business",
      expectSection: "Overview",
      readyText: "Details",
      shot: "prj-003-overview.png",
    },
  ];

  for (const spec of pages) {
    await page.goto(spec.url, { waitUntil: "networkidle", timeout: 45000 });
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
    });
    await page.getByTestId("project-workspace-header").waitFor({
      timeout: 15000,
    });
    if (spec.ready) {
      await page.getByTestId(spec.ready).first().waitFor({ timeout: 15000 });
    }
    if (spec.readyText) {
      await page.getByText(spec.readyText, { exact: true }).first().waitFor({
        timeout: 15000,
      });
    }
    const info = await page.evaluate(inspectHeader);
    result.pages[spec.key] = info;
    if (info.h1Count !== 1) {
      throw new Error(`${spec.key} h1 count ${info.h1Count}`);
    }
    if (info.giantH1.length) {
      throw new Error(`${spec.key} shouty h1 ${JSON.stringify(info.giantH1)}`);
    }
    if (info.shoutyDupes.length) {
      throw new Error(`${spec.key} leftover section h2 ${info.shoutyDupes}`);
    }
    if (info.code !== spec.expectCode) {
      throw new Error(`${spec.key} code ${info.code} != ${spec.expectCode}`);
    }
    if (info.name !== spec.expectName) {
      throw new Error(`${spec.key} name ${info.name} != ${spec.expectName}`);
    }
    if (info.section !== spec.expectSection) {
      throw new Error(
        `${spec.key} section ${info.section} != ${spec.expectSection}`
      );
    }
    if (!info.tabs.includes("project-tab-overview")) {
      throw new Error(`${spec.key} missing overview tab`);
    }
    const square = /^0px( 0px){0,3}$/.test(info.squareBack || "");
    if (!square) {
      throw new Error(`${spec.key} back control not square: ${info.squareBack}`);
    }
    const shotPath = path.join(OUT, spec.shot);
    await page.screenshot({ path: shotPath, fullPage: false });
    result.shots[spec.key] = shotPath;
  }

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
