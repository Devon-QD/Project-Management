import { NextResponse } from "next/server";

import { roleHasPermission } from "@/lib/permissions/matrix";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";
import { ensureContractLibrary } from "@/modules/contracts/library";
import {
  getPrimaryContract,
  listCertificates,
  listClaims,
  listCompletionDates,
  listNotices,
  listProjectDeadlines,
  listSecurities,
} from "@/modules/contracts/store";
import { registerCsv, type RegisterKind } from "@/modules/contracts/export-registers";
import { listChangeOrders } from "@/modules/field-control/store";
import { canViewProject } from "@/lib/permissions/project-acl";
import { projectForSession } from "@/modules/projects/resolve";

const KINDS: RegisterKind[] = [
  "claims",
  "notices",
  "variations",
  "certificates",
  "securities",
  "eot",
];

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (
    !roleHasPermission(session.role_name, "contracts.export") &&
    !roleHasPermission(session.role_name, "claims.export")
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  await ensureSqlSotHydrated();
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") ?? "";
  const kind = (url.searchParams.get("kind") ?? "claims") as RegisterKind;
  if (!KINDS.includes(kind)) {
    return NextResponse.json({ error: "Unknown register" }, { status: 400 });
  }
  // Same org and a project the caller may open (member, or Admin bypass):
  // anything else is "Not found", exactly like a project that does not exist.
  const project = projectForSession(session, projectId);
  if (!project || !canViewProject(session, project.id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  ensureContractLibrary();
  const contract = getPrimaryContract(project.id);
  const csv = registerCsv(kind, {
    claims: listClaims(project.id),
    notices: listNotices(project.id),
    variations: listChangeOrders(project.id),
    certificates: listCertificates(project.id),
    securities: listSecurities(project.id),
    eot: contract ? listCompletionDates(contract.id) : [],
    deadlines: listProjectDeadlines(project.id),
  });
  const safe = project.code.replace(/[^A-Za-z0-9_-]/g, "") || "project";
  return new NextResponse("\uFEFF" + csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${safe}-${kind}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
