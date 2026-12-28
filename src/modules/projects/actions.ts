"use server";

import { revalidatePath } from "next/cache";
import { connection } from "next/server";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { emitEvent } from "@/lib/events/emit";
import { SampleQaProjectError } from "@/lib/persistence/state";
import {
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import type { SessionPayload } from "@/lib/auth/session";
import { portalHomeForEmail } from "@/lib/auth/portal-home";
import { requireSession } from "@/modules/auth/actions";
import { listLocalUsers } from "@/lib/auth/local-users";
import { canDeleteProject } from "@/modules/projects/can-delete";
import { previewFidicCloseOut } from "@/modules/contracts/close-out";
import {
  completeProject,
  listIncompleteProjectTasks,
} from "@/modules/projects/complete";
import {
  addProjectMember,
  autoWbsNumberingEnabled,
  getProjectMember,
  createProjectFromWizard,
  getProject,
  getTemplate,
  procurementOnSchedule,
  setAutoWbsNumbering,
  setProcurementEnabled,
  setProcurementOnSchedule,
  setProjectSite,
  listCustomFieldDefs,
  listProjectMembers,
  listProjects,
  removeProjectMember,
  listSavedViews,
  listTemplates,
  softDeleteProject,
} from "@/modules/projects/store";
import {
  notifyProjectCompleted,
  notifyProjectMemberChange,
} from "@/modules/notifications/engine";
import { projectProcurementFootprint } from "@/modules/projects/procurement-module";
import { deletePackagesForProject } from "@/modules/procurement/packages/store";
import { createTasksFromTemplate } from "@/modules/tasks/store";
import {
  commitLiveProject,
  resolveLiveProject,
} from "@/lib/live/resolve-project";
import {
  ensureSqlSotHydrated,
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { geocodeAddress, reverseGeocode } from "@/modules/projects/geocode";
import { normalizeSiteInput } from "@/modules/projects/site-pin";
import {
  canViewProject,
  filterVisibleProjects,
} from "@/lib/permissions/project-acl";
import { isProjectTeamRole } from "@/modules/projects/team-roles";
import { commitBeforeReply } from "@/lib/persistence/request";

const PROJECT_SOT = new Set(["projects", "project_members", "tasks"]);

function revalidateProjectShell(projectId: string) {
  // Layout type expires the workspace chrome (Procurement tab lives there).
  // Page-only revalidatePath leaves Next 15's layout cache tag in place.
  revalidatePath(`/projects/${projectId}`, "layout");
  revalidatePath(`/projects/${projectId}/settings`);
  revalidatePath(`/projects/${projectId}/procurement`);
  revalidatePath(`/projects/${projectId}/schedule`);
  revalidatePath(`/projects/${projectId}/reports`);
  revalidatePath(`/projects/${projectId}/dashboard`);
  revalidatePath(`/projects/${projectId}/team`);
  revalidatePath(`/projects/${projectId}/taking-over`);
  revalidatePath(`/projects/${projectId}/payments`);
  revalidatePath("/procurement");
}

function revalidateCompletedProject(projectId: string) {
  revalidatePath("/");
  revalidatePath("/projects");
  revalidatePath("/my-work");
  revalidatePath("/masters");
  revalidatePath("/inbox");
  revalidateProjectShell(projectId);
}

export async function listProjectsAction(status?: string) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  await ensureSqlSotHydrated();
  await reloadSqlCollections(new Set(["projects", "project_members", "tasks"]), {
    force: true,
  });
  return filterVisibleProjects(
    session,
    listProjects(
      status
        ? {
            status: status as
              | "draft"
              | "active"
              | "on_hold"
              | "completed"
              | "cancelled",
          }
        : undefined
    )
  );
}

export async function getProjectWorkspaceAction(id: string) {
  await connection();
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  // RAM-first, then forced SQL on miss. Never cache a not-found across workers.
  const project = await resolveLiveProject(id);
  if (!project) return null;
  if (!canViewProject(session, id)) return null;
  return {
    project,
    members: listProjectMembers(id),
    fieldDefs: listCustomFieldDefs(),
  };
}

/** Team page — always re-read members so add/remove is visible on the other workers. */
export async function getProjectTeamAction(id: string) {
  await connection();
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  await reloadSqlCollections(new Set(["projects", "project_members"]), {
    force: true,
  });
  const project = getProject(id) ?? (await resolveLiveProject(id));
  if (!project) return null;
  if (!canViewProject(session, id)) return null;
  return {
    project,
    members: listProjectMembers(id),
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

/**
 * Typed-in project fields from the wizard (`cf:<key>`, or the field key
 * itself for the two original fields). Formula fields are never stored.
 */
function wizardCustomFields(formData: FormData, legacy: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...legacy };
  for (const def of listCustomFieldDefs()) {
    const raw = formData.get(`cf:${def.key}`) ?? formData.get(def.key);
    if (raw === null) continue;
    const value = String(raw).trim().slice(0, 500);
    if (value || def.key in legacy) out[def.key] = value;
  }
  return out;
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
      site_address: z.string().optional(),
      site_lat: z.string().optional(),
      site_lng: z.string().optional(),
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
      site_address: String(formData.get("site_address") ?? ""),
      site_lat: String(formData.get("site_lat") ?? ""),
      site_lng: String(formData.get("site_lng") ?? ""),
    });

  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message ?? "Invalid",
    };
  }

  const site = normalizeSiteInput({
    site_address: parsed.data.site_address,
    site_lat: parsed.data.site_lat,
    site_lng: parsed.data.site_lng,
  });
  if (!site.ok) {
    return { ok: false as const, error: site.error };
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

  let created;
  try {
    created = createProjectFromWizard({
      org_id: session.org_id,
      name: parsed.data.name,
      code: parsed.data.code || undefined,
      description: parsed.data.description,
      template_id: templateId,
      client_company_id: parsed.data.client_company_id || null,
      start_date: parsed.data.start_date || null,
      end_date: parsed.data.end_date || null,
      custom_fields: wizardCustomFields(formData, {
        contract_no: parsed.data.contract_no ?? "",
        ward: parsed.data.ward ?? "",
      }),
      procurement_enabled: formData.get("procurement_enabled") === "on",
      site_address: site.value.site_address,
      site_lat: site.value.site_lat,
      site_lng: site.value.site_lng,
      creator: { id: session.sub, name: session.full_name },
    });
  } catch (err) {
    if (err instanceof SampleQaProjectError) {
      return { ok: false as const, error: err.message };
    }
    throw err;
  }
  const { project, templateTasks } = created;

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

  // /projects is the home list (Portfolio merged here).
  revalidatePath("/");
  revalidatePath("/projects");
  revalidatePath(`/projects/${project.id}`);
  revalidatePath(`/projects/${project.id}/dashboard`);
  // Hard-nav to /projects/{id}/dashboard must see SQL on every worker.
  if (!(await commitLiveProject(project.id))) {
    return {
      ok: false as const,
      error:
        "Project was saved but peers are still catching up. Open Projects and click it — do not create it again.",
    };
  }

  return { ok: true as const, project: getProject(project.id) ?? project };
}

export async function addMemberAction(formData: FormData) {
  const session = await requireSession();
  const project_id = String(formData.get("project_id") ?? "");
  try {
    await requirePermission(session, "projects.edit", { projectId: project_id });
  } catch {
    return { ok: false as const, error: "Permission denied." };
  }
  const user_id = String(formData.get("user_id") ?? "");
  const rawRole = String(formData.get("project_role") ?? "member");
  const project_role = isProjectTeamRole(rawRole) ? rawRole : "member";
  await reloadSqlCollections(new Set(["projects", "project_members"]));
  const user = listLocalUsers().find((u) => u.id === user_id);
  if (!getProject(project_id) || !user) {
    return { ok: false as const, error: "Invalid project or user" };
  }
  if (user.status !== "active") {
    return { ok: false as const, error: "That person is not an active user." };
  }
  const project = getProject(project_id);
  const already = listProjectMembers(project_id).some((m) => m.user_id === user.id);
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
  if (!already && project) {
    await notifyProjectMemberChange({
      org_id: session.org_id,
      project_id,
      project_code: project.code,
      project_name: project.name,
      event_key: "member.added",
      actor: session,
      user,
      project_role,
      remainingUserIds: listProjectMembers(project_id).map((m) => m.user_id),
    });
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: "member.added",
      entity_type: "project",
      entity_id: project_id,
      project_id,
      payload: {
        user_id: user.id,
        user_name: user.full_name,
        project_role,
      },
    });
  }
  revalidateProjectShell(project_id);
  await flushPersistence(null);
  return { ok: true as const, member };
}

export async function removeMemberAction(projectId: string, memberId: string) {
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId });
  } catch {
    return { ok: false as const, error: "Permission denied." };
  }
  await reloadSqlCollections(new Set(["projects", "project_members"]));
  if (!getProject(projectId)) {
    return { ok: false as const, error: "Project not found." };
  }
  const before = getProjectMember(projectId, memberId);
  const result = removeProjectMember(projectId, memberId);
  if (!result.ok) {
    return { ok: false as const, error: result.error, code: result.code };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "member_removed",
    entity_type: "project",
    entity_id: projectId,
    entity_label: result.member.user_name,
    project_id: projectId,
    before_data: before,
  });
  const project = getProject(projectId);
  const removedUser = listLocalUsers().find((u) => u.id === result.member.user_id);
  if (project && removedUser) {
    await notifyProjectMemberChange({
      org_id: session.org_id,
      project_id: projectId,
      project_code: project.code,
      project_name: project.name,
      event_key: "member.removed",
      actor: session,
      user: removedUser,
      project_role: result.member.project_role,
      remainingUserIds: listProjectMembers(projectId).map((m) => m.user_id),
    });
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: "member.removed",
      entity_type: "project",
      entity_id: projectId,
      project_id: projectId,
      payload: {
        user_id: removedUser.id,
        user_name: removedUser.full_name,
      },
    });
  }
  revalidateProjectShell(projectId);
  await flushPersistence(null);
  return { ok: true as const, member: result.member };
}

export async function listViewsAction() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  return listSavedViews();
}

async function softDeleteProjectForSession(
  session: SessionPayload,
  projectId: string
): Promise<
  | { ok: true; projectId: string }
  | { ok: false; error: string; denied?: boolean }
> {
  const project = getProject(projectId);
  if (!project) {
    return { ok: false, error: "Project not found." };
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
    return { ok: false, error: "Permission denied.", denied: true };
  }

  const before = { ...project };
  const deleted = softDeleteProject(projectId);
  if (!deleted) {
    return { ok: false, error: "Project not found." };
  }
  deletePackagesForProject(projectId);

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

  return { ok: true, projectId };
}

function revalidateDeletedProjects(projectIds: string[]) {
  revalidatePath("/");
  revalidatePath("/projects");
  for (const id of projectIds) {
    revalidatePath(`/projects/${id}`);
  }
}

export async function deleteProjectAction(projectId: string) {
  ensureDemoSeed();
  const session = await requireSession();
  const result = await softDeleteProjectForSession(session, projectId);
  if (!result.ok) {
    if (result.denied) throw new PermissionDeniedError("projects.delete");
    return { ok: false as const, error: result.error };
  }

  revalidateDeletedProjects([projectId]);
  await flushPersistence(null);
  return { ok: true as const, projectId };
}

const bulkDeleteIdsSchema = z
  .array(z.string().trim().min(1).max(64))
  .min(1)
  .max(100);

export async function deleteProjectsAction(projectIds: string[]) {
  ensureDemoSeed();
  const session = await requireSession();
  const parsed = bulkDeleteIdsSchema.safeParse(projectIds);
  if (!parsed.success) {
    return { ok: false as const, error: "No projects selected." };
  }
  const unique = [...new Set(parsed.data)];

  await reloadSqlCollections(PROJECT_SOT);

  const deleted: string[] = [];
  let lastError: string | null = null;
  let denied = false;
  for (const id of unique) {
    const result = await softDeleteProjectForSession(session, id);
    if (result.ok) {
      deleted.push(result.projectId);
    } else {
      lastError = result.error;
      if (result.denied) denied = true;
    }
  }

  if (deleted.length === 0) {
    if (denied) throw new PermissionDeniedError("projects.delete");
    return {
      ok: false as const,
      error: lastError ?? "Project not found.",
    };
  }

  revalidateDeletedProjects(deleted);
  await flushPersistence(null);
  return { ok: true as const, projectIds: deleted };
}

export async function completeProjectAction(projectId: string) {
  ensureDemoSeed();
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId });
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }
  await reloadSqlCollections(
    new Set([
      "projects",
      "project_members",
      "tasks",
      "contract_deadlines",
      "project_contracts",
      "contract_completion_events",
      "contract_dnps",
      "contract_payment_certificates",
      "payment_applications",
    ])
  );
  const before = getProject(projectId);
  if (!before) return { ok: false as const, error: "Project not found" };
  const result = completeProject(projectId);
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      incomplete: result.incomplete ?? [],
    };
  }

  if (!result.already) {
    await logAudit({
      session,
      org_id: session.org_id,
      action: "complete",
      entity_type: "project",
      entity_id: result.project.id,
      entity_label: result.project.name,
      project_id: result.project.id,
      before_data: { status: before.status },
      after_data: {
        status: result.project.status,
        completed_at: result.snapshot.completed_at,
        open_po_count: result.openPos.length,
      },
    });
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: "project.completed",
      entity_type: "project",
      entity_id: result.project.id,
      project_id: result.project.id,
      payload: {
        name: result.project.name,
        code: result.project.code,
        snapshot: result.snapshot,
      },
    });
    await notifyProjectCompleted({
      org_id: session.org_id,
      project_id: result.project.id,
      code: result.project.code,
      name: result.project.name,
      actor: session,
    });
  }

  revalidateCompletedProject(projectId);
  await flushPersistence(null);
  return {
    ok: true as const,
    projectId,
    already: result.already,
    snapshot: result.snapshot,
    openPoCount: result.openPos.length,
    fidic: result.fidic
      ? {
          toc: result.fidic.toc?.number ?? null,
          dnpExpires: result.fidic.dnp?.expires_at ?? null,
          completionCert: result.fidic.completionCert?.number ?? null,
          finalCert: result.fidic.finalCert?.number ?? null,
          retentionHeld: result.fidic.retentionHeld,
        }
      : null,
  };
}

export async function getProjectSettingsAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const project = await resolveLiveProject(projectId);
  if (!project) return null;
  if (!canViewProject(session, projectId)) return null;
  await reloadSqlCollections(
    new Set([
      "tasks",
      "project_contracts",
      "contract_completion_events",
      "contract_dnps",
      "contract_payment_certificates",
    ])
  );
  return {
    project,
    procurementEnabled: project.procurement_enabled !== false,
    procurementOnSchedule: procurementOnSchedule(project),
    autoWbsNumbering: autoWbsNumberingEnabled(project),
    footprint: projectProcurementFootprint(projectId),
    incompleteTasks: listIncompleteProjectTasks(project.id),
    fidic: previewFidicCloseOut(project.id),
  };
}

export async function updateProjectSiteAction(formData: FormData) {
  const session = await requireSession();
  const projectId = String(formData.get("project_id") ?? "").trim();
  try {
    await requirePermission(session, "projects.edit", { projectId });
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }
  if (!getProject(projectId)) {
    return { ok: false as const, error: "Project not found" };
  }
  const site = normalizeSiteInput({
    site_address: formData.get("site_address"),
    site_lat: formData.get("site_lat"),
    site_lng: formData.get("site_lng"),
  });
  if (!site.ok) {
    return { ok: false as const, error: site.error };
  }
  setProjectSite(projectId, site.value);
  revalidateProjectShell(projectId);
  await flushPersistence(null);
  return { ok: true as const, site: site.value };
}

export async function geocodeSiteAddressAction(query: string) {
  await requireSession();
  const q = query.trim();
  if (!q) return { ok: false as const, error: "Enter a site address." };
  try {
    const hit = await geocodeAddress(q);
    if (!hit)
      return { ok: false as const, error: "No match for that address." };
    return { ok: true as const, hit };
  } catch (err) {
    return {
      ok: false as const,
      error: err instanceof Error ? err.message : "Geocode failed",
    };
  }
}

export async function reverseGeocodeSiteAction(lat: number, lng: number) {
  await requireSession();
  const site = normalizeSiteInput({ site_lat: lat, site_lng: lng });
  if (!site.ok || site.value.site_lat == null || site.value.site_lng == null) {
    return {
      ok: false as const,
      error: site.ok ? "Invalid coordinates." : site.error,
    };
  }
  try {
    const hit = await reverseGeocode(site.value.site_lat, site.value.site_lng);
    if (!hit) {
      return {
        ok: true as const,
        hit: {
          lat: site.value.site_lat,
          lng: site.value.site_lng,
          display_name: "",
        },
      };
    }
    return { ok: true as const, hit };
  } catch {
    return {
      ok: true as const,
      hit: {
        lat: site.value.site_lat,
        lng: site.value.site_lng,
        display_name: "",
      },
    };
  }
}

export async function setProjectAutoWbsNumberingAction(
  projectId: string,
  enabled: boolean
) {
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId });
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }
  if (!getProject(projectId)) {
    return { ok: false as const, error: "Project not found" };
  }
  setAutoWbsNumbering(projectId, enabled);
  revalidateProjectShell(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, enabled };
}

export async function setProjectProcurementEnabledAction(
  projectId: string,
  enabled: boolean
) {
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId });
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }
  if (!getProject(projectId)) {
    return { ok: false as const, error: "Project not found" };
  }
  setProcurementEnabled(projectId, enabled);
  revalidateProjectShell(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, enabled };
}

export async function setProjectProcurementOnScheduleAction(
  projectId: string,
  enabled: boolean
) {
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId });
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }
  const project = getProject(projectId);
  if (!project || project.procurement_enabled === false) {
    return {
      ok: false as const,
      error: "Turn on the procurement module first.",
    };
  }
  setProcurementOnSchedule(projectId, enabled);
  revalidateProjectShell(projectId);
  revalidatePath("/procurement");
  await commitBeforeReply(session);
  return { ok: true as const, enabled };
}

export async function listOrgUsersForProjectAction() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  // A portal guest never needs the staff list.
  if (portalHomeForEmail(session.email)) return [];
  return listLocalUsers()
    .filter((u) => u.status === "active")
    .map((u) => ({
      id: u.id,
      full_name: u.full_name,
      role_name: u.role_name,
      email: u.email,
    }));
}
