import { NextResponse } from "next/server";

import { exportAuditLog } from "@/lib/audit/query";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { parseAuditParams } from "@/modules/audit/params";
import { getSession } from "@/modules/auth/actions";

const COLUMNS = [
  "occurred_at",
  "actor_name",
  "actor_email",
  "actor_role",
  "source",
  "module",
  "action",
  "event_key",
  "entity_type",
  "entity_id",
  "entity_label",
  "project_id",
  "changed_fields",
  "before_data",
  "after_data",
  "ip",
  "user_agent",
  "session_id",
  "session_ip",
  "session_user_agent",
  "request_id",
  "hash",
] as const;

function cell(v: unknown) {
  if (v === null || v === undefined) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  // Neutralise spreadsheet formula injection, then RFC 4180 quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!roleHasPermission(session.role_name, "audit.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { filters } = parseAuditParams(new URL(request.url).searchParams);
  const rows = await exportAuditLog(filters);
  const lines = [
    COLUMNS.join(","),
    ...rows.map((r) =>
      COLUMNS.map((c) =>
        cell(c === "changed_fields" ? r.changed_fields.join("; ") : r[c])
      ).join(",")
    ),
  ];
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(`\uFEFF${lines.join("\r\n")}\r\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="pm-tu-audit-${stamp}.csv"`,
      "cache-control": "no-store",
    },
  });
}
