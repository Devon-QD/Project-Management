/**
 * Import wizard + ProgressFill load modal: inside scroll, sticky actions,
 * no body scroll lock. Preview only — does not Apply.
 *   node scripts/qa-import-modal-scroll.mjs
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const STORE =
  "/Users/devon/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files";
const OUT = path.join(STORE, "media/import-modal-scroll");
const XML = path.join(
  STORE,
  "internal/adventure-schedule/adventure-housing-baseline-20260423.xml"
);
const MPP = path.join(process.cwd(), "fixtures/schedule/mpp9task.mpp");

const result = {
  ok: false,
  health: null,
  version: null,
  checks: [],
  shots: {},
  errors: [],
};

function check(name, ok, detail = "") {
  result.checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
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
      await page.getByLabel(/Authenticator code|code/i).fill("123456");
      await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
      continue;
    }
    if (!pathName.startsWith("/login")) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`login did not leave /login: ${page.url()}`);
}

function layoutProbe() {
  const wizard = document.querySelector("[data-testid='msp-import-wizard']");
  const body = wizard?.querySelector("[data-slot='dialog-body']");
  const footer = wizard?.querySelector("[data-slot='dialog-footer']");
  const next = [...(wizard?.querySelectorAll("button") ?? [])].find((el) =>
    /^(Next|Import|Create project)/.test((el.textContent ?? "").trim())
  );
  const html = getComputedStyle(document.documentElement);
  const bodyStyle = getComputedStyle(document.body);
  const footerBox = footer?.getBoundingClientRect();
  const nextBox = next?.getBoundingClientRect();
  const vh = window.innerHeight;
  return {
    scrollable: wizard?.getAttribute("data-dialog-scrollable") === "true",
    radius: wizard ? getComputedStyle(wizard).borderRadius : null,
    bodyOverflowY: body ? getComputedStyle(body).overflowY : null,
    bodyScrollHeight: body?.scrollHeight ?? 0,
    bodyClientHeight: body?.clientHeight ?? 0,
    footerBottom: footerBox ? footerBox.bottom : null,
    nextBottom: nextBox ? nextBox.bottom : null,
    nextVisible: Boolean(
      next &&
        nextBox &&
        nextBox.height > 0 &&
        nextBox.bottom <= vh + 1 &&
        nextBox.top >= -1
    ),
    footerVisible: Boolean(
      footer &&
        footerBox &&
        footerBox.height > 0 &&
        footerBox.bottom <= vh + 1
    ),
    htmlOverflow: html.overflow,
    bodyOverflow: bodyStyle.overflow,
    vh,
  };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1280, height: 640 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

try {
  fs.mkdirSync(OUT, { recursive: true });
  if (!fs.existsSync(XML)) throw new Error(`missing XML: ${XML}`);
  result.health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  result.version = result.health?.version ?? result.health?.appVersion ?? null;

  await login(page);
  await page.goto(`${BASE}/projects/new`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "Import schedule" }).waitFor({
    timeout: 20000,
  });
  await page.getByRole("button", { name: "Import schedule" }).click();
  const wizard = page.getByTestId("msp-import-wizard");
  await wizard.waitFor({ timeout: 10000 });

  const xmlWait = wizard.getByRole("button", { name: "Next" }).waitFor({
    state: "visible",
    timeout: 120000,
  });
  const progress = page.locator("[data-import-progress]");
  await wizard.locator('input[type="file"]').setInputFiles(XML);
  await progress.waitFor({ timeout: 15000 }).catch(() => null);
  if (await progress.count()) {
    const cancel = page.locator("[data-import-progress-cancel]");
    const cancelBox = await cancel.boundingBox().catch(() => null);
    check(
      "load_cancel_visible",
      Boolean(cancelBox && cancelBox.y + cancelBox.height <= 640 + 1),
      cancelBox ? `bottom=${Math.round(cancelBox.y + cancelBox.height)}` : "missing"
    );
    await page.screenshot({
      path: path.join(OUT, "load-progress.png"),
      fullPage: false,
    });
    result.shots.progress = path.join(OUT, "load-progress.png");
  } else {
    check("load_cancel_visible", false, "progress modal did not appear");
  }
  await xmlWait;

  const mapping = await page.evaluate(layoutProbe);
  check("wizard_scrollable", mapping.scrollable === true, String(mapping.scrollable));
  check(
    "square_frost",
    mapping.radius === "0px",
    `radius=${mapping.radius}`
  );
  check(
    "body_overflow_y",
    mapping.bodyOverflowY === "auto" || mapping.bodyOverflowY === "scroll",
    mapping.bodyOverflowY
  );
  check("next_visible_mapping", mapping.nextVisible, JSON.stringify(mapping));
  check("footer_visible_mapping", mapping.footerVisible);
  check(
    "no_html_scroll_lock",
    mapping.htmlOverflow !== "hidden",
    `html=${mapping.htmlOverflow} body=${mapping.bodyOverflow}`
  );
  await page.screenshot({
    path: path.join(OUT, "wizard-mapping.png"),
    fullPage: false,
  });
  result.shots.mapping = path.join(OUT, "wizard-mapping.png");

  const nextBtn = wizard.getByRole("button", { name: "Next" });
  await nextBtn.click();
  await wizard.locator("[data-msp-preview]").waitFor({ timeout: 15000 });
  const preview = await page.evaluate(layoutProbe);
  check("next_visible_preview", preview.nextVisible, JSON.stringify(preview));
  check("footer_visible_preview", preview.footerVisible);

  const body = wizard.locator("[data-slot='dialog-body']");
  const scrolled = await body.evaluate((el) => {
    const before = el.scrollTop;
    el.scrollTop = el.scrollHeight;
    const after = el.scrollTop;
    return {
      before,
      after,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      canScroll: el.scrollHeight > el.clientHeight + 1,
    };
  });
  check(
    "dialog_body_scrolls",
    scrolled.canScroll ? scrolled.after > scrolled.before : true,
    JSON.stringify(scrolled)
  );
  await page.screenshot({
    path: path.join(OUT, "wizard-preview.png"),
    fullPage: false,
  });
  result.shots.preview = path.join(OUT, "wizard-preview.png");

  await nextBtn.click();
  await wizard.locator("[data-msp-summary]").waitFor({ timeout: 15000 });
  const summary = await page.evaluate(layoutProbe);
  const apply = wizard.getByRole("button", {
    name: /Create project & import|^Import$/,
  });
  const applyBox = await apply.boundingBox();
  check(
    "apply_visible_summary",
    Boolean(
      applyBox &&
        applyBox.y >= 0 &&
        applyBox.y + applyBox.height <= 640 + 1
    ),
    applyBox
      ? `bottom=${Math.round(applyBox.y + applyBox.height)}`
      : "missing"
  );
  check("footer_visible_summary", summary.footerVisible);
  await page.screenshot({
    path: path.join(OUT, "wizard-summary.png"),
    fullPage: false,
  });
  result.shots.summary = path.join(OUT, "wizard-summary.png");

  await page.keyboard.press("Escape");
  await wizard.waitFor({ state: "hidden", timeout: 8000 });

  if (fs.existsSync(MPP)) {
    await page.getByRole("button", { name: "Import schedule" }).click();
    await wizard.waitFor({ timeout: 10000 });
    const mppNext = wizard.getByRole("button", { name: "Next" }).waitFor({
      state: "visible",
      timeout: 60000,
    });
    await wizard.locator('input[type="file"]').setInputFiles(MPP);
    await progress.waitFor({ timeout: 15000 }).catch(() => null);
    if (await progress.count()) {
      await page.screenshot({
        path: path.join(OUT, "load-progress-mpp.png"),
        fullPage: false,
      });
      result.shots.progressMpp = path.join(OUT, "load-progress-mpp.png");
    }
    await mppNext;
    check(
      "mpp_preview_next",
      await wizard.getByRole("button", { name: "Next" }).isVisible()
    );
    await page.keyboard.press("Escape");
  }

  result.ok = result.checks.every((c) => c.ok);
} catch (e) {
  result.errors.push(String(e?.message ?? e));
  try {
    await page.screenshot({
      path: path.join(OUT, "error.png"),
      fullPage: false,
    });
    result.shots.error = path.join(OUT, "error.png");
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, "qa.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (!result.ok || result.errors.length) process.exit(1);
