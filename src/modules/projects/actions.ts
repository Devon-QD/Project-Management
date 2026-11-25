"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { emitEvent } from "@/lib/events/emit";
import {
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listLocalUsers } from "@/lib/auth/local-users";
import { canDeleteProject } from "@/modules/projects/can-delete";
import {
  addProjectMember,
  createProjectFromWizard,
  getProject,
  getTemplate,
  listCustomFieldDefs,
  listProjectMembers,
  listProjects,
  listSavedViews,
  listTemplates,
  softDeleteProject,
} from "@/modules/projects/store";
import { createTasksFromTemplate } from "@/modules/tasks/store";

export async function listProjectsAction(status?: string) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  return listProjects(
    status
      ? { status: status as "draft" | "active" | "on_hold" | "completed" | "cancelled" }
      : undefined
  );
}

export async function getProjectWorkspaceAction(id: string) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const project = getProject(id);
  if (!project) return null;
  return {
    project,
    members: listProjectMembers(id),
    fieldDefs: listCustomFieldDefs(),
  };
}

export async function wizardMetaAction() {
  const session = await requireSession();
  await requirePermission(session, "projects.create");
  return {
    templates: listTemplates(),
    fieldDefs: listCustomFieldDefs(),
    users: listLocalUsers().map((u) => ({
      id: u.id,
      full_name: u.full_name,
      role_name: u.role_name,
    })),
  };
}

export async function createProjectAction(formData: FormData) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.create");

  const parsed = z
    .object({
      name: z.string().min(1).max(200),
      code: z.string().optional(),
      description: z.string().optional(),
      template_id: z.string().optional(),
      client_company_id: z.string().optional(),
      start_date: z.string().optional(),
      end_date: z.string().optional(),
      contract_no: z.string().optional(),
      ward: z.string().optional(),
    })
    .safeParse({
      name: String(formData.get("name") ?? ""),
      code: String(formData.get("code") ?? ""),
      description: String(formData.get("description") ?? ""),
      template_id: String(formData.get("template_id") ?? ""),
      client_company_id: String(formData.get("client_company_id") ?? ""),
      start_date: String(formData.get("start_date") ?? ""),
      end_date: String(formData.get("end_date") ?? ""),
      contract_no: String(formData.get("contract_no") ?? ""),
      ward: String(formData.get("ward") ?? ""),
    });

  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const templateId = parsed.data.template_id || null;
  if (templateId && !getTemplate(templateId)) {
    return { ok: false as const, error: "Unknown project template." };
  }

  // Blank / custom wizard sends starter_task fields; keep them after flow absorb.
  const starterTasks = formData
    .getAll("starter_task")
    .map((v) => String(v).trim())
    .filter(Boolean)
    .slice(0, 100);

  const { project, templateTasks } = createProjectFromWizard({
    org_id: session.org_id,
    name: parsed.data.name,
    code: parsed.data.code || undefined,
    description: parsed.data.description,
    template_id: templateId,
    client_company_id: parsed.data.client_company_id || null,
    start_date: parsed.data.start_date || null,
    end_date: parsed.data.end_date || null,
    custom_fields: {
      contract_no: parsed.data.contract_no ?? "",
      ward: parsed.data.ward ?? "",
    },
    creator: { id: session.sub, name: session.full_name },
  });

  const seededTasks = templateTasks.length
    ? templateTasks
    : starterTasks.map((title) => ({ title, duration_days: 7 }));

  if (seededTasks.length) {
    createTasksFromTemplate({
      org_id: session.org_id,
      project_id: project.id,
      tasks: seededTasks,
      start_date: project.start_date,
    });
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "project",
    entity_id: project.id,
    entity_label: project.name,
    project_id: project.id,
    after_data: project,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "project.created",
    entity_type: "project",
    entity_id: project.id,
    project_id: project.id,
    payload: { name: project.name, code: project.code },
  });

  // Portfolio (/) and /projects must re-read the shared in-memory store.
  revalidatePath("/");
  revalidatePath("/projects");

  return { ok: true as const, project };
}

export async function addMemberAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "projects.edit");
  const project_id = String(formData.get("project_id") ?? "");
  const user_id = String(formData.get("user_id") ?? "");
  const project_role = String(formData.get("project_role") ?? "member");
  const user = listLocalUsers().find((u) => u.id === user_id);
  if (!getProject(project_id) || !user) {
    return { ok: false as const, error: "Invalid project or user" };
  }
  const member = addProjectMember({
    project_id,
    user_id: user.id,
    user_name: user.full_name,
    project_role,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "member_added",
    entity_type: "project",
    entity_id: project_id,
    entity_label: user.full_name,
    project_id,
  });
  return { ok: true as const, member };
}

export async function listViewsAction() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  return listSavedViews();
}

export async function deleteProjectAction(projectId: string) {
  ensureDemoSeed();
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project) {
    return { ok: false as const, error: "Project not found." };
  }
  if (!canDeleteProject(session, project)) {
    await logAudit({
      session,
      org_id: session.org_id,
      action: "permission_denied",
      entity_type: "project",
      entity_id: projectId,
      entity_label: "projects.delete",
      project_id: projectId,
    });
    throw new PermissionDeniedError("projects.delete");
  }

  const before = { ...project };
  const deleted = softDeleteProject(projectId);
  if (!deleted) {
    return { ok: false as const, error: "Project not found." };
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "project",
    entity_id: project.id,
    entity_label: project.name,
    project_id: project.id,
    before_data: before,
    after_data: deleted,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "project.deleted",
    entity_type: "project",
    entity_id: project.id,
    project_id: project.id,
    payload: { name: project.name, code: project.code },
  });

  revalidatePath("/");
  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);

  return { ok: true as const, projectId };
}

export async function listOrgUsersForProjectAction() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  return listLocalUsers().map((u) => ({
    id: u.id,
    full_name: u.full_name,
    role_name: u.role_name,
  }));
}
