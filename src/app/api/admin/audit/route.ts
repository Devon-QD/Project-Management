import { NextResponse } from "next/server";

import { queryAuditLog, verifyAuditLogChain } from "@/lib/audit/query";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { parseAuditParams } from "@/modules/audit/params";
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
  if (searchParams.get("kind") === "verify") {
    return NextResponse.json(await verifyAuditLogChain());
  }
  const { filters, page } = parseAuditParams(searchParams);
  if (searchParams.get("kind") === "auth") filters.module = "auth";
  const { rows, total } = await queryAuditLog(filters, page, 50);
  return NextResponse.json({ logs: rows, total, page });
}
