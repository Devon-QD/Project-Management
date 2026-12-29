import { NextResponse } from "next/server";

import { roleHasPermission } from "@/lib/permissions/matrix";
import { canViewProject } from "@/lib/permissions/project-acl";
import { getSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { reportPart } from "@/modules/reports/report-document";
import { resolveLiveReportRun } from "@/modules/reports/resolve-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server PDF: Playwright prints the same /print/reports/[runId] page the
 * Print button opens. The page is loaded from this server's loopback
 * address (never the request Host header) with the caller's own cookies.
 */
export async function GET(request: Request, ctx: { params: Promise<{ runId: string }> }) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!roleHasPermission(session.role_name, "reports.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { runId } = await ctx.params;
  const run = await resolveLiveReportRun(runId);
  const project = run ? getProject(run.project_id) : null;
  if (!run?.data || !project || !canViewProject(session, run.project_id)) {
    return NextResponse.json({ error: "Report not found" }, { status: 404 });
  }
  const query = new URL(request.url).searchParams;
  const part = reportPart(query.get("part"));
  const paper = query.get("paper") === "letter" ? "letter" : "a4";
  const port = process.env.PM_TU_PORT || process.env.PORT || "3000";
  const target = `http://127.0.0.1:${port}/print/reports/${encodeURIComponent(run.id)}?paper=${paper}&part=${part}`;

  let chromium: typeof import("playwright").chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    return NextResponse.json(
      { error: "PDF engine (Playwright) is not installed on this server; use Print instead." },
      { status: 503 }
    );
  }

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      extraHTTPHeaders: { cookie: request.headers.get("cookie") ?? "" },
      colorScheme: "light",
    });
    const page = await context.newPage();
    const res = await page.goto(target, { waitUntil: "networkidle", timeout: 45_000 });
    if (!res || !res.ok() || !(await page.$("[data-report-run]"))) {
      return NextResponse.json({ error: "Could not render the report" }, { status: 502 });
    }
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({
      printBackground: true,
      preferCSSPageSize: true,
      format: paper === "letter" ? "Letter" : "A4",
    });
    const safeCode = project.code.replace(/[^A-Za-z0-9_-]/g, "") || "project";
    const name = `${safeCode}-${part === "appendix" ? "report-appendix" : "report"}-${run.period_end ?? run.created_at.slice(0, 10)}.pdf`;
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "private, no-store",
      },
    });
  } finally {
    await browser.close();
  }
}
