"use server";

import { logAudit } from "@/lib/audit/log";
import { CONFLICT_MESSAGE } from "@/lib/live/types";
import {
  ensureSqlSotHydrated,
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import {
  getProject,
  listProjectMembers,
  listProjects,
  setProjectRoadmap,
} from "@/modules/projects/store";
import {
  projectRoadmapItems,
  taskRoadmapItems,
  type RoadmapItem,
} from "@/modules/roadmap/items";
import { moveRoadmapItemSchema } from "@/modules/roadmap/schemas";
import {
  getTask,
  groupTasksByProject,
  listAllTasks,
  listTasks,
  updateTask,
  type RoadmapHorizon,
} from "@/modules/tasks/store";

async function reloadRoadmapSources() {
  await ensureSqlSotHydrated();
  await reloadSqlCollections(
    new Set(["projects", "project_members", "tasks"]),
    { force: true }
  );
}

export type RoadmapPayload = {
  scope: "org" | "project";
  projectId: string | null;
  items: RoadmapItem[];
  canEdit: boolean;
  stakeholderDefault: boolean;
};

export async function getOrgRoadmapAction(): Promise<RoadmapPayload> {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  await reloadRoadmapSources();

  const projects = listProjects().filter((p) => p.org_id === session.org_id);
  const tasksByProject = groupTasksByProject(listAllTasks());
  const membersByProject = new Map(
    projects.map((p) => [p.id, listProjectMembers(p.id)] as const)
  );
  const items = projectRoadmapItems(projects, tasksByProject, membersByProject);
  const canEdit =
    session.role_name !== "Viewer" &&
    projects.some((p) => canWriteProject(session, p.id));

  return {
    scope: "org",
    projectId: null,
    items,
    canEdit,
    stakeholderDefault: session.role_name === "Viewer",
  };
}

export async function getProjectRoadmapAction(
  projectId: string
): Promise<RoadmapPayload | null> {
  const session = await requireSession();
  await requirePermission(session, "projects.view", { projectId });
  await reloadRoadmapSources();

  const project = getProject(projectId);
  if (!project) return null;
  const items = taskRoadmapItems(project, listTasks(projectId));
  return {
    scope: "project",
    projectId,
    items,
    canEdit: canWriteProject(session, projectId),
    stakeholderDefault: session.role_name === "Viewer",
  };
}

export async function moveRoadmapItemAction(input: {
  kind: "project" | "task";
  id: string;
  version: number;
  roadmap_horizon: RoadmapHorizon | null;
  target_quarter?: string | null;
}) {
  const session = await requireSession();
  const parsed = moveRoadmapItemSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid",
      message: parsed.error.issues[0]?.message ?? "Invalid roadmap move",
    };
  }

  await reloadRoadmapSources();
  const data = parsed.data;

  if (data.kind === "project") {
    const before = getProject(data.id);
    if (!before) return { ok: false as const, error: "not_found" };
    await requirePermission(session, "projects.edit", { projectId: data.id });
    if (!canWriteProject(session, data.id)) {
      return { ok: false as const, error: "forbidden" };
    }
    const result = setProjectRoadmap(
      data.id,
      {
        roadmap_horizon: data.roadmap_horizon,
        target_quarter:
          data.target_quarter !== undefined
            ? data.target_quarter
            : before.target_quarter ?? null,
      },
      data.version
    );
    if (!result.ok) {
      return result.error === "conflict"
        ? {
            ok: false as const,
            error: "conflict",
            message: CONFLICT_MESSAGE,
            project: result.project,
          }
        : { ok: false as const, error: result.error };
    }
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "project",
      entity_id: data.id,
      entity_label: result.project.name,
      project_id: data.id,
      before_data: {
        roadmap_horizon: before.roadmap_horizon ?? null,
        target_quarter: before.target_quarter ?? null,
      },
      after_data: {
        roadmap_horizon: result.project.roadmap_horizon ?? null,
        target_quarter: result.project.target_quarter ?? null,
      },
      changed_fields: ["roadmap_horizon", "target_quarter"],
    });
    await flushPersistence();
    return { ok: true as const, kind: "project" as const, project: result.project };
  }

  const before = getTask(data.id);
  if (!before) return { ok: false as const, error: "not_found" };
  await requirePermission(session, "tasks.edit", {
    projectId: before.project_id,
  });
  if (!canWriteProject(session, before.project_id)) {
    return { ok: false as const, error: "forbidden" };
  }
  const result = updateTask(
    data.id,
    {
      roadmap_horizon: data.roadmap_horizon,
      target_quarter:
        data.target_quarter !== undefined
          ? data.target_quarter
          : before.target_quarter ?? null,
    },
    data.version
  );
  if (!result.ok) {
    return result.error === "conflict"
      ? {
          ok: false as const,
          error: "conflict",
          message: CONFLICT_MESSAGE,
          task: result.task,
        }
      : { ok: false as const, error: result.error };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "task",
    entity_id: data.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: {
      roadmap_horizon: before.roadmap_horizon ?? null,
      target_quarter: before.target_quarter ?? null,
    },
    after_data: {
      roadmap_horizon: result.task.roadmap_horizon ?? null,
      target_quarter: result.task.target_quarter ?? null,
    },
    changed_fields: ["roadmap_horizon", "target_quarter"],
  });
  await flushPersistence();
  return { ok: true as const, kind: "task" as const, task: result.task };
}
