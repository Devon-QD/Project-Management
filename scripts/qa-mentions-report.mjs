/** Report assessment/notes @mentions: Kevin tags Sara; Sara is alerted; print/PDF show plain @Name. */
import { chromium } from "@playwright/test";
const base = process.env.BASE ?? "http://127.0.0.1:3000";
const DEMO = "00000000-0000-4000-8000-000000000501";
const SARA = "00000000-0000-4000-8000-000000000103";
const VINCE = "00000000-0000-4000-8000-000000000104";
let fails = 0;
const check = (n, ok, d = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${n}${d ? ` — ${d}` : ""}`);
};
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Password123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page
    .getByRole("heading", { name: "Portfolio" })
    .waitFor({ timeout: 30000 });
  return page;
}
const b = await chromium.launch();
try {
  const k = await login(b, "pm@pm-tu.local");
  const s = await login(b, "viewer@pm-tu.local");
  await k.goto(`${base}/projects/${DEMO}/reports`);
  if (!(await k.locator("#rpt-assessment").count())) {
    await k.getByRole("button", { name: /Generate report/ }).click();
    await k.locator("#rpt-assessment").waitFor({ timeout: 30000 });
  }
  const notes = k.getByRole("combobox", { name: "Notes" });
  await notes.waitFor({ timeout: 10000 });
  await notes.click();
  await k.keyboard.press("Control+End");
  await notes.pressSequentially(`\nFollow-up ${Date.now()}: @`, { delay: 15 });
  const lb = k.getByRole("listbox", { name: "Mention a person" });
  await lb.waitFor();
  const offered = await lb.getByRole("option").allTextContents();
  check(
    "only people who can view reports are offered",
    !offered.some((t) => t.includes("Sara")) &&
      offered.some((t) => t.includes("Vince")),
    offered.join(" | ")
  );
  await k.keyboard.type("vin");
  await k.keyboard.press("Enter");
  await k.keyboard.type("to confirm cube results.");
  const narr = k.getByRole("combobox", { name: "Assessment" });
  check("assessment is a mention editor", (await narr.count()) === 1);
  await k.getByRole("button", { name: "Save assessment" }).click();
  await k.getByText("Saved.").waitFor({ timeout: 10000 });
  const runId =
    new URL(k.url()).searchParams.get("run") ??
    (await k.locator("[id^=narrative-]").first().getAttribute("id")).replace(
      "narrative-",
      ""
    );
  // Sara alerted
  let feed;
  for (let i = 0; i < 10; i++) {
    feed = await (
      await s.request.get(`${base}/api/notifications?limit=10`)
    ).json();
    if (/project report/.test(feed.items[0]?.title ?? "")) break;
    await s.waitForTimeout(500);
  }
  const n = feed.items[0];
  check(
    "Vince notified for report mention",
    /mentioned you in project report/.test(n?.title ?? ""),
    n?.title
  );
  check(
    "deep link to the report assessment",
    n?.href?.includes(`reports?run=${runId}&highlight=report-text-${runId}`),
    n?.href
  );
  const toast = s
    .locator("[data-sonner-toast]")
    .filter({ hasText: "project report" })
    .first();
  await toast.waitFor({ timeout: 25000 });
  check("Vince gets a toast", true);
  await s.goto(`${base}${n.href}`);
  await s
    .locator(`#report-text-${runId}.mention-highlight`)
    .waitFor({ timeout: 15000 });
  check("deep link highlights the assessment/notes block", true);
  check(
    "screen shows chip",
    (await s
      .locator(
        "#rpt-assessment ~ * .mention-chip, .rpt-screen-only .mention-chip"
      )
      .count()) > 0
  );
  // Print + PDF
  const printHtml = await (
    await k.request.get(`${base}/print/reports/${runId}`)
  ).text();
  check("print shows plain @Vince Viewer", printHtml.includes("@Vince Viewer"));
  check(
    "print has no raw token",
    !printHtml.includes(`](${VINCE})`) && !printHtml.includes("@[")
  );
  const pdf = await k.request.get(`${base}/api/reports/runs/${runId}/pdf`);
  check(
    "PDF endpoint renders",
    pdf.ok() && (pdf.headers()["content-type"] ?? "").includes("pdf"),
    `${pdf.status()} ${pdf.headers()["content-type"]}`
  );
  const pdfBody = (await pdf.body()).toString("latin1");
  check("PDF bytes have no raw token", !pdfBody.includes(VINCE));
} finally {
  await b.close();
}
console.log(fails ? `${fails} failed` : "all passed");
process.exit(fails ? 1 : 0);
