import { NextResponse } from "next/server";

import { reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission } from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { getSession } from "@/modules/auth/actions";
import { addDays, entryCost, listTimesheetEntries, weekStart } from "@/modules/field/timesheets";
import { listTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Quote, and defuse spreadsheet formula injection (=, +, -, @ at the start).
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  if (!canViewProject(session, id) || !hasPermission(session, "field.view", { projectId: id })) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  await reloadSqlCollections(new Set(["timesheet_entries", "tasks"]));
  const weekParam = new URL(request.url).searchParams.get("week") ?? "";
  const from = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(weekParam) ? weekParam : new Date().toISOString().slice(0, 10));
  const to = addDays(from, 6);
  const taskName = new Map(listTasks(id).map((t) => [t.id, `${t.wbs_code ? `${t.wbs_code} ` : ""}${t.title}`]));
  const header = ["Date", "Type", "Name", "Trade / plant", "Task", "Hours", "Overtime", "Rate (TTD/h)", "Cost (TTD)", "Status", "Entered by", "Approved by", "Notes"];
  const lines = [header.join(",")];
  for (const e of listTimesheetEntries(id, { from, to })) {
    lines.push(
      [e.work_date, e.kind === "equipment" ? "Plant" : "Labour", e.name, e.trade, e.task_id ? taskName.get(e.task_id) ?? "" : "", e.hours, e.overtime_hours, e.rate ?? "", entryCost(e) ?? "", e.status, e.created_by, e.approved_by ?? "", e.notes]
        .map(csvCell)
        .join(",")
    );
  }
  return new NextResponse("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="timesheets-${from}.csv"`,
      "cache-control": "no-store",
    },
  });
}
