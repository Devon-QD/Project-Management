"use server";

import { requirePermission } from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { preparePgRequest } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { runScheduleChecks } from "@/modules/schedule/quality/checks";
import { scheduleSnapshot } from "@/modules/schedule/quality/snapshot";
import type { ScheduleCheckReport } from "@/modules/schedule/quality/types";

/** The 14-point check on the project's schedule as it stands (Gantt: Check schedule). */
export async function scheduleCheckAction(
  projectId: string
): Promise<{ ok: true; report: ScheduleCheckReport } | { ok: false; error: string }> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  if (!canViewProject(session, projectId)) return { ok: false, error: "Project not found." };
  await preparePgRequest(null);
  try {
    return { ok: true, report: runScheduleChecks(scheduleSnapshot(projectId)) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The check failed." };
  }
}
