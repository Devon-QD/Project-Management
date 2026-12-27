"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { settingsForSave } from "@/modules/schedule/view-settings";
import {
  MAX_VIEWS,
  VIEW_NAME_MAX,
  cleanViewName,
  countViews,
  createScheduleView,
  deleteScheduleView,
  getScheduleView,
  listViewsFor,
  updateScheduleView,
  viewAccess,
  viewNameTaken,
  type ScheduleView,
  type ScheduleViewListItem,
} from "@/modules/schedule/views-store";

const SOT = new Set(["schedule_views"]);

type Fail = { ok: false; error: string };

const nameSchema = z
  .string()
  .transform(cleanViewName)
  .pipe(
    z
      .string()
      .min(1, "Give the view a name.")
      .max(VIEW_NAME_MAX, `Keep the name to ${VIEW_NAME_MAX} characters.`)
  );

const saveSchema = z.object({
  projectId: z.string().min(1),
  name: nameSchema,
  shared: z.boolean(),
  settings: z.unknown(),
});

const updateSchema = z.object({
  viewId: z.string().min(1),
  name: nameSchema.optional(),
  settings: z.unknown().optional(),
});

/** Shared views are the team's: saving or changing one needs schedule.edit. */
function canEditShared(session: SessionPayload, projectId: string) {
  return (
    canWriteProject(session, projectId) &&
    hasPermission(session, "schedule.edit", { projectId })
  );
}

function projectInOrg(session: SessionPayload, projectId: string) {
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return null;
  if (!canViewProject(session, projectId)) return null;
  return project;
}

/** Log the refusal (as requirePermission does) without throwing at the client. */
async function deniedShared(session: SessionPayload, projectId: string, viewId?: string): Promise<Fail> {
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "schedule_view",
    entityId: viewId ?? null,
  }).catch(() => undefined);
  return {
    ok: false,
    error: "Shared views can only be saved or changed by people who can edit the schedule.",
  };
}

function auditRow(v: ScheduleView) {
  return {
    name: v.name,
    shared: v.shared,
    owner: v.owner,
    settings: v.settings,
  };
}

export async function listScheduleViewsAction(projectId: string): Promise<
  | { ok: true; views: ScheduleViewListItem[]; canShare: boolean }
  | Fail
> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId: projectId });
  if (!projectInOrg(session, projectId)) return { ok: false, error: "Project not found." };
  await reloadSqlCollections(SOT);
  const canShare = canEditShared(session, projectId);
  return {
    ok: true,
    views: listViewsFor(projectId, { userId: session.sub, canEditShared: canShare }),
    canShare,
  };
}

export async function saveScheduleViewAction(
  input: z.input<typeof saveSchema>
): Promise<{ ok: true; view: ScheduleViewListItem } | Fail> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the view." };
  }
  const { projectId, name, shared } = parsed.data;
  const project = projectInOrg(session, projectId);
  if (!project) return { ok: false, error: "Project not found." };
  const canShare = canEditShared(session, projectId);
  if (shared && !canShare) return deniedShared(session, projectId);
  let settings;
  try {
    settings = settingsForSave(parsed.data.settings);
  } catch {
    return { ok: false, error: "Those view settings could not be read." };
  }
  await reloadSqlCollections(SOT);
  if (viewNameTaken({ projectId, name, shared, owner: session.sub })) {
    return {
      ok: false,
      error: shared
        ? `There is already a shared view called "${name}".`
        : `You already have a view called "${name}".`,
    };
  }
  if (countViews({ projectId, shared, owner: session.sub }) >= MAX_VIEWS) {
    return { ok: false, error: `That's the limit of ${MAX_VIEWS} views. Delete one first.` };
  }
  const view = createScheduleView({
    org_id: session.org_id,
    project_id: projectId,
    name,
    owner: session.sub,
    shared,
    settings,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "schedule_view",
    entity_id: view.id,
    entity_label: view.name,
    project_id: projectId,
    after_data: auditRow(view),
    changed_fields: ["name", "shared", "settings"],
  });
  await flushPersistence(null);
  return { ok: true, view: { ...view, mine: true, canChange: true } };
}

/** Rename a view, or overwrite its settings with the current Gantt setup. */
export async function updateScheduleViewAction(
  input: z.input<typeof updateSchema>
): Promise<{ ok: true; view: ScheduleViewListItem } | Fail> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the view." };
  }
  await reloadSqlCollections(SOT);
  const before = getScheduleView(parsed.data.viewId);
  if (!before || before.org_id !== session.org_id || !projectInOrg(session, before.project_id)) {
    return { ok: false, error: "View not found." };
  }
  const canShare = canEditShared(session, before.project_id);
  const access = viewAccess(before, { userId: session.sub, canEditShared: canShare });
  if (!access.see) return { ok: false, error: "View not found." };
  if (!access.change) return deniedShared(session, before.project_id, before.id);

  const patch: { name?: string; settings?: unknown } = {};
  const changed: string[] = [];
  if (parsed.data.name !== undefined && parsed.data.name !== before.name) {
    if (
      viewNameTaken({
        projectId: before.project_id,
        name: parsed.data.name,
        shared: before.shared,
        owner: session.sub,
        exceptId: before.id,
      })
    ) {
      return { ok: false, error: `There is already a view called "${parsed.data.name}".` };
    }
    patch.name = parsed.data.name;
    changed.push("name");
  }
  if (parsed.data.settings !== undefined) {
    try {
      patch.settings = settingsForSave(parsed.data.settings);
    } catch {
      return { ok: false, error: "Those view settings could not be read." };
    }
    if (JSON.stringify(patch.settings) !== JSON.stringify(before.settings)) {
      changed.push("settings");
    } else {
      delete patch.settings;
    }
  }
  if (!changed.length) {
    return { ok: true, view: { ...before, mine: access.mine, canChange: true } };
  }
  const view = updateScheduleView(before.id, patch);
  if (!view) return { ok: false, error: "View not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "schedule_view",
    entity_id: view.id,
    entity_label: view.name,
    project_id: view.project_id,
    before_data: auditRow(before),
    after_data: auditRow(view),
    changed_fields: changed,
  });
  await flushPersistence(null);
  return { ok: true, view: { ...view, mine: access.mine, canChange: true } };
}

export async function deleteScheduleViewAction(viewId: string): Promise<{ ok: true } | Fail> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  await reloadSqlCollections(SOT);
  const before = getScheduleView(viewId);
  if (!before || before.org_id !== session.org_id || !projectInOrg(session, before.project_id)) {
    return { ok: false, error: "View not found." };
  }
  const canShare = canEditShared(session, before.project_id);
  const access = viewAccess(before, { userId: session.sub, canEditShared: canShare });
  if (!access.see) return { ok: false, error: "View not found." };
  if (!access.change) return deniedShared(session, before.project_id, before.id);
  deleteScheduleView(before.id);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "schedule_view",
    entity_id: before.id,
    entity_label: before.name,
    project_id: before.project_id,
    before_data: auditRow(before),
    changed_fields: [],
  });
  await flushPersistence(null);
  return { ok: true };
}
