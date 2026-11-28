import { NextResponse } from "next/server";

import { roleHasPermission } from "@/lib/permissions/matrix";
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
import { getProject } from "@/modules/projects/store";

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
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") ?? "";
  const kind = (url.searchParams.get("kind") ?? "claims") as RegisterKind;
  if (!KINDS.includes(kind)) {
    return NextResponse.json({ error: "Unknown register" }, { status: 400 });
  }
  const project = getProject(projectId);
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  ensureContractLibrary();
  const contract = getPrimaryContract(projectId);
  const csv = registerCsv(kind, {
    claims: listClaims(projectId),
    notices: listNotices(projectId),
    variations: listChangeOrders(projectId),
    certificates: listCertificates(projectId),
    securities: listSecurities(projectId),
    eot: contract ? listCompletionDates(contract.id) : [],
    deadlines: listProjectDeadlines(projectId),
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
