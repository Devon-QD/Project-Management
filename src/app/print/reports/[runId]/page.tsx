import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { canViewProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { AutoPrint } from "@/modules/reports/auto-print";
import { plainMentions } from "@/modules/mentions/plain";
import { ReportDocument, reportPart } from "@/modules/reports/report-document";
import { resolveLiveReportRun } from "@/modules/reports/resolve-run";

type Props = {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{ paper?: string; part?: string; autoprint?: string }>;
};

export const metadata: Metadata = { title: "Project report (print)" };

/** Print-only rendering of a saved report; also the source of the server PDF. */
export default async function PrintReportPage({ params, searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "reports.view");
  const { runId } = await params;
  const { paper, part, autoprint } = await searchParams;
  const run = await resolveLiveReportRun(runId);
  if (
    !run?.data ||
    !getProject(run.project_id) ||
    !canViewProject(session, run.project_id)
  ) {
    notFound();
  }
  const size = paper === "letter" ? "Letter" : "A4";

  return (
    <div className="print-sheet">
      <style
        dangerouslySetInnerHTML={{
          __html: `html,body{background:#e5e7eb!important;color-scheme:light}
.print-sheet{box-sizing:border-box;max-width:${size === "A4" ? "210mm" : "8.5in"};margin:24px auto;background:#fff;padding:13mm 15mm 16mm;box-shadow:0 2px 12px rgba(0,0,0,.15)}
@media print{html,body{background:#fff!important}.print-sheet{max-width:none;margin:0;padding:0;box-shadow:none}}`,
        }}
      />
      <ReportDocument
        data={run.data}
        mode="print"
        paper={size}
        part={reportPart(part)}
        meta={{
          runId: run.id,
          narrative: plainMentions(run.narrative),
          notes: plainMentions(run.notes),
          textUpdatedAt: run.text_updated_at ?? null,
          textUpdatedBy: run.text_updated_by ?? null,
        }}
      />
      {autoprint === "1" ? <AutoPrint /> : null}
    </div>
  );
}
