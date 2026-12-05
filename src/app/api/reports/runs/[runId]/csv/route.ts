import { NextResponse } from "next/server";

import { roleHasPermission } from "@/lib/permissions/matrix";
import { canViewProject } from "@/lib/permissions/project-acl";
import { getSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { REPORT_CSV_TABLES, reportTableCsv, type ReportCsvTable } from "@/modules/reports/csv";
import { resolveLiveReportRun } from "@/modules/reports/resolve-run";

export const dynamic = "force-dynamic";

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
  const table = new URL(request.url).searchParams.get("table") ?? "";
  if (!(REPORT_CSV_TABLES as readonly string[]).includes(table)) {
    return NextResponse.json({ error: "Unknown table" }, { status: 400 });
  }
  const safeCode = project.code.replace(/[^A-Za-z0-9_-]/g, "") || "project";
  const stamp = run.period_end ?? run.created_at.slice(0, 10);
  return new NextResponse("\uFEFF" + reportTableCsv(run.data, table as ReportCsvTable), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${safeCode}-${table}-${stamp}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
