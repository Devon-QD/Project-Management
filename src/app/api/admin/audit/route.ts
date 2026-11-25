import { NextResponse } from "next/server";

import { listAuditLogs, listAuthEvents, verifyAuditChain } from "@/lib/audit/store";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { getSession } from "@/modules/auth/actions";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!roleHasPermission(session.role_name, "audit.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const kind = searchParams.get("kind") ?? "audit";
  const orgId = session.org_id || DEMO_ORG_ID;

  if (kind === "auth") {
    return NextResponse.json({ events: listAuthEvents(50) });
  }
  if (kind === "verify") {
    return NextResponse.json(verifyAuditChain(orgId));
  }
  return NextResponse.json({ logs: listAuditLogs(orgId, 50) });
}
