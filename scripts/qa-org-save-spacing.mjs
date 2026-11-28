/** Verify org save-button spacing + sibling settings panels. */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT =
  process.env.ORG_SAVE_SHOT ??
  path.join(
    process.env.HOME ?? "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-26016d9d-ff58-41a4-862b-dafc52f5287c/files/media/org-save-spacing.png"
  );

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("d3serv@outlook.com");
  await page.getByLabel("Password").fill("Password1");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(
    (u) => u.pathname.includes("/login/mfa") || !u.pathname.startsWith("/login"),
    { timeout: 15000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code|code/i).fill("123456");
    await page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

function inspectSave(sel) {
  const btn =
    document.querySelector(sel) ||
    [...document.querySelectorAll("button")].find((b) =>
      /save/i.test(b.textContent || "")
    );
  const form = btn?.closest("form") || btn?.closest("[data-slot='card']");
  const footer = btn?.closest("[data-slot='card-footer'], .form-actions");
  if (!btn || !form) {
    return { ok: false, reason: "missing btn/form", sel };
  }
  const cs = getComputedStyle(form);
  const br = btn.getBoundingClientRect();
  const fr = form.getBoundingClientRect();
  const pad = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  const fcs = footer ? getComputedStyle(footer) : null;
  return {
    ok: true,
    path: location.pathname,
    formClass: typeof form.className === "string" ? form.className : "",
    hasSurface: form.classList.contains("panel-float"),
    hasDense: form.classList.contains("panel-dense"),
    hasFormActions: Boolean(footer),
    pad,
    gapToFormBottom: fr.bottom - br.bottom,
    gapToFormLeft: br.left - fr.left,
    footerPadTop: fcs ? parseFloat(fcs.paddingTop) || 0 : null,
    footerBorderTop: fcs ? fcs.borderTopWidth : null,
    footerMarginTop: fcs ? parseFloat(fcs.marginTop) || 0 : null,
    version:
      document.querySelector("[data-testid='app-version']")?.textContent ??
      document.body.innerText.match(/v1\.\d+\.\d+[-\d]*/)?.[0] ??
      null,
  };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});

const result = { ok: false, out: OUT, pages: {} };

try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await loginAdmin(page);

  await page.goto(`${BASE}/settings/organization`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  await page.getByTestId("org-settings-save").waitFor({ timeout: 15000 });
  result.pages.org = await page.evaluate(inspectSave, "[data-testid='org-settings-save']");

  const org = result.pages.org;
  if (!org.ok) throw new Error(`org inspect failed: ${org.reason}`);
  if (org.pad.bottom < 12) {
    throw new Error(`org form pad-bottom too small: ${org.pad.bottom}`);
  }
  if (org.gapToFormBottom < 12) {
    throw new Error(`save flush to card bottom: ${org.gapToFormBottom}`);
  }
  if (org.gapToFormLeft < 12) {
    throw new Error(`save flush to card left: ${org.gapToFormLeft}`);
  }
  if (!org.hasFormActions) throw new Error("org missing .form-actions footer");
  if (org.footerPadTop != null && org.footerPadTop < 12) {
    throw new Error(`form-actions pad-top too small: ${org.footerPadTop}`);
  }

  await page.screenshot({ path: OUT, fullPage: false });
  result.fileExists = fs.existsSync(OUT);
  result.fileBytes = result.fileExists ? fs.statSync(OUT).size : 0;
  if (!result.fileExists || result.fileBytes < 400) {
    throw new Error(`screenshot missing or tiny: ${OUT} (${result.fileBytes} bytes)`);
  }

  await page.goto(`${BASE}/settings/email`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  result.pages.email = await page.evaluate(inspectSave, "form button[type='submit']");
  if (!result.pages.email.ok) throw new Error("email inspect failed");
  if (result.pages.email.pad.bottom < 12) {
    throw new Error(`email pad-bottom ${result.pages.email.pad.bottom}`);
  }
  if (result.pages.email.gapToFormBottom < 12) {
    throw new Error(`email save flush: ${result.pages.email.gapToFormBottom}`);
  }
  if (!result.pages.email.hasFormActions) {
    throw new Error("email missing .form-actions footer");
  }

  await page.goto(`${BASE}/account/notifications`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  result.pages.notifications = await page.evaluate(
    inspectSave,
    "form button[type='submit']"
  );
  if (!result.pages.notifications.ok) throw new Error("notifications inspect failed");
  if (result.pages.notifications.pad.bottom < 12) {
    throw new Error(`notif pad-bottom ${result.pages.notifications.pad.bottom}`);
  }
  if (result.pages.notifications.gapToFormBottom < 12) {
    throw new Error(
      `notif save flush: ${result.pages.notifications.gapToFormBottom}`
    );
  }

  await page.goto(`${BASE}/settings`, {
    waitUntil: "networkidle",
    timeout: 45000,
  });
  result.pages.hub = await page.evaluate(() => {
    const tile = document.querySelector("a[href='/settings/organization']");
    if (!tile) return { ok: false };
    const cs = getComputedStyle(tile);
    return {
      ok: true,
      pad: parseFloat(cs.paddingBottom) || 0,
      radius: cs.borderRadius,
      hasDense: tile.classList.contains("panel-dense"),
    };
  });
  if (!result.pages.hub.ok) throw new Error("hub tile missing");
  if (result.pages.hub.pad < 12) {
    throw new Error(`hub tile pad ${result.pages.hub.pad}`);
  }
  const radius = result.pages.hub.radius;
  const square = /^0px( 0px){0,3}$/.test(radius) || radius === "0px";
  if (!square) throw new Error(`hub tile not square: ${radius}`);

  result.build = org.version;
  result.ok = true;
} catch (e) {
  result.error = String(e?.message ?? e);
  try {
    await page.screenshot({
      path: OUT.replace(/\.png$/, "-error.png"),
      fullPage: false,
    });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
