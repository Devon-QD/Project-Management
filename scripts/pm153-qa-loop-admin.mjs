/**
 * PM-153 QA loop: users edit, roles, audit, settings hub.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const NEW_NAME = `Vince QA ${stamp}`;
const CUSTOM_PASS = `CustomPass${stamp}!!`;

const out = {
  when: new Date().toISOString(),
  base: BASE,
  buildId: null,
  ok: false,
  checks: {},
  errors: [],
};

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  if (!page.url().includes("/login/mfa")) {
    await page.getByLabel("Email").fill("d3serv@outlook.com");
    await page.getByLabel("Password").fill("Password1");
    await page.getByRole("button", { name: /sign in|log in/i }).click();
  }
  await page.waitForURL(
    (u) => u.pathname === "/login/mfa" || !u.pathname.startsWith("/login"),
    { timeout: 20000 }
  );
  if (page.url().includes("/login/mfa")) {
    await page.getByLabel(/Authenticator code/i).fill("123456");
    await page.getByRole("button", { name: /^Verify$/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 20000,
    });
  }
}

async function broke(page) {
  return page
    .getByText(/Something broke|Application error/i)
    .first()
    .isVisible()
    .catch(() => false);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())));
});
const page = await context.newPage();
page.on("pageerror", (e) =>
  out.errors.push(`pageerror: ${String(e).slice(0, 300)}`)
);

try {
  const probe = await page.goto(`${BASE}/login`, {
    waitUntil: "domcontentloaded",
  });
  out.buildId = probe?.headers()?.["x-pm-tu-build"] ?? null;
  await page.evaluate(async () => {
    if (!("caches" in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  });

  await loginAdmin(page);

  // --- Settings hub ---
  const hub = { ok: false, details: {} };
  await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
  hub.details.url = page.url();
  hub.details.broke = await broke(page);
  hub.details.h1 = await page.locator("h1").first().innerText().catch(() => null);
  const cardLabels = [
    "Users",
    "Roles",
    "Audit",
    "Email",
    "Scale",
    "Extend",
    "Cost codes",
  ];
  hub.details.cards = {};
  for (const label of cardLabels) {
    hub.details.cards[label] =
      (await page.getByRole("link", { name: new RegExp(label, "i") }).count()) >
        0 || (await page.getByText(label, { exact: true }).count()) > 0;
  }
  hub.details.sidebarLinks = await page
    .locator("aside a")
    .evaluateAll((els) =>
      els.map((a) => ({
        href: a.getAttribute("href"),
        text: (a.textContent || "").trim(),
      }))
    )
    .catch(() => []);
  hub.details.sidebarHasSettings = hub.details.sidebarLinks.some((l) =>
    /Settings/i.test(l.text)
  );

  await page.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
  hub.details.adminRedirect = page.url();
  hub.details.adminLandsOnSettings = page.url().includes("/settings");
  hub.ok =
    !hub.details.broke &&
    hub.details.adminLandsOnSettings &&
    hub.details.cards.Users &&
    hub.details.cards.Roles &&
    hub.details.cards.Audit &&
    hub.details.sidebarHasSettings;
  out.checks.settingsHub = hub;

  // Deep-link cards
  const deep = { ok: false, routes: {} };
  const routes = [
    ["/admin/users", /Users|User management|Invite/i],
    ["/admin/roles", /Roles|Permissions/i],
    ["/admin/audit", /Audit/i],
    ["/settings/email", /Email/i],
    ["/settings/scale", /Scale/i],
    ["/settings/extend", /Extend/i],
    ["/settings/cost-codes", /Cost code/i],
  ];
  for (const [path, heading] of routes) {
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    const isBroke = await broke(page);
    const h = await page.locator("h1").first().innerText().catch(() => "");
    deep.routes[path] = {
      url: page.url(),
      broke: isBroke,
      h1: h,
      ok: !isBroke && heading.test(h),
    };
  }
  deep.ok = Object.values(deep.routes).every((r) => r.ok);
  out.checks.deepLinks = deep;

  // --- Users ---
  const users = {
    ok: false,
    editNameVisible: false,
    setPasswordVisible: false,
    resetPasswordVisible: false,
    nameSaved: false,
    passwordSet: false,
    passwordReset: false,
    loginWithCustom: false,
    loginWithDefault: false,
    roleChange: false,
    badgeShowsNewName: false,
    broke: false,
  };
  await page.goto(`${BASE}/admin/users`, { waitUntil: "networkidle" });
  users.broke = await broke(page);
  const row = page.getByTestId("user-row-viewer@pm-tu.local");
  await row.waitFor({ timeout: 10000 });
  await row.click();
  const panel = page.getByTestId("users-edit-panel");
  await panel.waitFor({ timeout: 5000 });
  users.editNameVisible =
    (await panel.getByRole("button", { name: "Edit name", exact: true }).count()) >
    0;
  users.setPasswordVisible =
    (await panel
      .getByRole("button", { name: "Set password", exact: true })
      .count()) > 0;
  users.resetPasswordVisible =
    (await panel
      .getByRole("button", { name: "Reset password", exact: true })
      .count()) > 0;

  if (users.editNameVisible) {
    await panel.getByRole("button", { name: "Edit name", exact: true }).click();
    const nameInput = panel.getByLabel(/Edit name for viewer@pm-tu.local/i);
    await nameInput.fill(NEW_NAME);
    await panel.getByRole("button", { name: /^Save$/i }).click();
    await page.getByText(/Name updated/i).waitFor({ timeout: 10000 });
    users.nameSaved = (await row.innerText()).includes(NEW_NAME);
  }

  const roleSelect = panel.locator("select").first();
  if (await roleSelect.count()) {
    const before = await roleSelect.inputValue().catch(() => null);
    const options = await roleSelect.locator("option").evaluateAll((os) =>
      os.map((o) => ({ value: o.value, text: o.textContent }))
    );
    const alt = options.find((o) => o.value && o.value !== before);
    if (alt) {
      await roleSelect.selectOption(alt.value);
      await page.waitForTimeout(800);
      users.roleChange = (await roleSelect.inputValue()) === alt.value;
      if (before) {
        await roleSelect.selectOption(before);
        await page.waitForTimeout(500);
      }
    }
  }

  if (users.setPasswordVisible) {
    await row
      .getByRole("button", { name: "Set password", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ timeout: 5000 });
    await dialog.getByLabel(/^New password$/i).fill(CUSTOM_PASS);
    await dialog.getByLabel(/Confirm password/i).fill(CUSTOM_PASS);
    await dialog.getByRole("button", { name: /Save password/i }).click();
    await page
      .getByText(/Password updated for viewer@pm-tu.local/i)
      .waitFor({ timeout: 10000 });
    users.passwordSet = true;
  }

  await context.clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("viewer@pm-tu.local");
  await page.getByLabel("Password").fill(CUSTOM_PASS);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  users.loginWithCustom = true;
  // Badge: aria-label carries full name without opening the menu (avoids portal race).
  const accountBtn = page.getByRole("button", {
    name: new RegExp(`Account menu,\\s*${NEW_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  });
  users.badgeAriaHasNewName = (await accountBtn.count()) > 0;
  // Also open menu and wait for visible label (not isVisible() which doesn't wait).
  await page.getByRole("button", { name: /Account menu/i }).click();
  await page
    .getByText(NEW_NAME, { exact: true })
    .first()
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => {
      users.badgeShowsNewName = true;
    })
    .catch(() => {
      users.badgeShowsNewName = false;
    });
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(200);

  await context.clearCookies();
  await loginAdmin(page);
  await page.goto(`${BASE}/admin/users`, { waitUntil: "networkidle" });
  const row2 = page.getByTestId("user-row-viewer@pm-tu.local");
  await row2.click();
  const panel2 = page.getByTestId("users-edit-panel");
  await panel2
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  const confirm = page
    .getByRole("button", { name: "Reset password", exact: true })
    .last();
  await confirm.waitFor({ timeout: 5000 });
  await confirm.click();
  await page
    .getByText(/Password for viewer@pm-tu.local reset to default/i)
    .waitFor({ timeout: 10000 });
  users.passwordReset = true;

  await context.clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill("viewer@pm-tu.local");
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 15000,
  });
  users.loginWithDefault = true;

  users.ok = Boolean(
    !users.broke &&
      users.editNameVisible &&
      users.setPasswordVisible &&
      users.resetPasswordVisible &&
      users.nameSaved &&
      users.passwordSet &&
      users.passwordReset &&
      users.loginWithCustom &&
      users.loginWithDefault &&
      (users.badgeShowsNewName || users.badgeAriaHasNewName)
  );
  out.checks.users = users;

  // --- Roles ---
  await context.clearCookies();
  await loginAdmin(page);
  const roles = { ok: false, details: {} };
  await page.goto(`${BASE}/admin/roles`, { waitUntil: "networkidle" });
  roles.details.broke = await broke(page);
  roles.details.h1 = await page.locator("h1").first().innerText().catch(() => null);
  const body = await page.locator("main, body").first().innerText();
  roles.details.hasAdmin = /Admin/i.test(body);
  roles.details.hasPM = /Project Manager/i.test(body);
  roles.details.hasProcurement = /Procurement/i.test(body);
  roles.details.hasViewer = /Viewer/i.test(body);
  roles.details.hasMatrix =
    (await page.locator("table").count()) > 0 ||
    /permission|users\.|projects\./i.test(body);
  roles.details.hasApproveLimit = /TT\$|50,?000|max/i.test(body);
  roles.ok =
    !roles.details.broke &&
    roles.details.hasAdmin &&
    roles.details.hasPM &&
    roles.details.hasViewer &&
    roles.details.hasMatrix;
  out.checks.roles = roles;

  // --- Audit ---
  const audit = { ok: false, details: {} };
  await page.goto(`${BASE}/admin/audit`, { waitUntil: "networkidle" });
  audit.details.broke = await broke(page);
  audit.details.h1 = await page.locator("h1").first().innerText().catch(() => null);
  audit.details.hasActivity =
    /invite|role_changed|name_changed|password|login|logout|activity/i.test(
      await page.locator("main, body").first().innerText()
    );
  audit.details.hasActivityFilters =
    (await page.getByRole("link", { name: "Changes", exact: true }).count()) >
    0;
  audit.details.hasAuthFilters =
    (await page.getByRole("link", { name: "Logins", exact: true }).count()) > 0;
  audit.details.hasFilters =
    audit.details.hasActivityFilters && audit.details.hasAuthFilters;

  if (audit.details.hasActivityFilters) {
    await page.getByRole("link", { name: "Changes", exact: true }).click();
    await page.waitForURL(/activity=changes/, { timeout: 10000 });
  } else {
    await page.goto(`${BASE}/admin/audit?activity=changes`, {
      waitUntil: "domcontentloaded",
    });
  }
  audit.details.filterUrlOk = page.url().includes("activity=changes");
  audit.details.filterBroke = await broke(page);
  audit.details.changesShowsMutations =
    /name_changed|password_set|password_reset|role_changed/i.test(
      await page.locator("main, body").first().innerText()
    );

  if (audit.details.hasAuthFilters) {
    await page.getByRole("link", { name: "Logins", exact: true }).click();
    await page.waitForURL(/auth=logins/, { timeout: 10000 });
  } else {
    await page.goto(`${BASE}/admin/audit?auth=logins`, {
      waitUntil: "domcontentloaded",
    });
  }
  audit.details.authFilterOk = page.url().includes("auth=logins");
  audit.details.loginsVisible = /login_success|login_mfa_pending|mfa_success/i.test(
    await page.locator("main, body").first().innerText()
  );

  audit.ok =
    !audit.details.broke &&
    !audit.details.filterBroke &&
    audit.details.hasActivity &&
    audit.details.hasFilters &&
    audit.details.filterUrlOk &&
    audit.details.authFilterOk;
  out.checks.audit = audit;

  out.ok = Boolean(
    out.checks.settingsHub?.ok &&
      out.checks.deepLinks?.ok &&
      out.checks.users?.ok &&
      out.checks.roles?.ok &&
      out.checks.audit?.ok
  );
} catch (err) {
  out.errors.push(String(err?.message ?? err));
} finally {
  await browser.close();
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
}
