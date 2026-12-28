"use server";

import { kpiHealthToKey } from "@/components/progress-fill";
import { projectKpis } from "@/lib/dashboard/kpis";
import type { HealthKey } from "@/lib/design-tokens";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { MAX_SHORTCUTS } from "@/lib/layout/project-shortcuts";
import { hasPermission } from "@/lib/permissions/check";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { listProjects } from "@/modules/projects/store";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { listTasks } from "@/modules/tasks/store";

export type ProjectShortcut = { id: string; name: string; health: HealthKey };

/** Names and health for the sidebar's projects: only ones this person may see. */
export async function projectShortcutsAction(ids: string[]): Promise<ProjectShortcut[]> {
  const session = await requireSession();
  if (!hasPermission(session, "projects.view") || !Array.isArray(ids)) return [];
  const wanted = ids.filter((id) => typeof id === "string").slice(0, MAX_SHORTCUTS);
  if (!wanted.length) return [];
  await reloadLiveSessionLists();
  const visible = new Map(
    filterVisibleProjects(session, listProjects()).map((p) => [p.id, p])
  );
  return wanted.flatMap((id) => {
    const p = visible.get(id);
    if (!p) return [];
    const tasks = listTasks(id);
    return [
      { id, name: p.name, health: kpiHealthToKey(projectKpis(tasks, baselineDatesFor(tasks)).health) },
    ];
  });
}
