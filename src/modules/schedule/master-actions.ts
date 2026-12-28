"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { projectKpis } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import {
  commitLiveMaster,
  resolveLiveMaster,
} from "@/lib/live/resolve-project";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import {
  canViewProject,
  filterVisibleProjects,
  orgBypassesProjectMembership,
} from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { contractMilestones } from "@/modules/contracts/gantt-milestones";
import { getPrimaryContract } from "@/modules/contracts/store";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { listProjectPackagesAction } from "@/modules/procurement/packages/actions";
import { PROCUREMENT_PHASES } from "@/modules/procurement/packages/phases";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { procurementOnSchedule } from "@/modules/projects/store";
import { orgResourceOverallocation, withoutDayCells } from "@/lib/schedule/overallocation";
import { packOverallocation } from "@/lib/schedule/overallocation-pack";
import { getGanttAction } from "@/modules/schedule/actions";
import {
  listAssignmentsForProjects,
  listResourcesForProjects,
  overallocCalendars,
  withTypedDays,
} from "@/modules/schedule/import/store";
import { filterTasksByWbsPrefix, packagePhases } from "@/modules/schedule/gantt-model";
import {
  computeInterfaceOverlay,
  computeMasterCpm,
} from "@/modules/schedule/interface-links";
import { memoTaskWorkCalendar } from "@/modules/schedule/import/store";
import {
  addInterfaceLink,
  addMasterMember,
  createMaster,
  deleteMaster,
  getMaster,
  interfacePickerTasks,
  listEligibleProjects,
  listInterfaceLinks,
  listMasterMembers,
  listMasters,
  memberProjects,
  removeInterfaceLink,
  removeMasterMember,
  replaceMembers,
  tasksForMaster,
  updateMaster,
} from "@/modules/schedule/master-store";
import { getTask } from "@/modules/tasks/store";

const MASTER_SOT = new Set([
  "master_schedules",
  "master_schedule_members",
  "master_interface_links",
]);

function revalidateMasters(id?: string) {
  revalidatePath("/masters");
  if (id) {
    revalidatePath(`/masters/${id}`);
    revalidatePath(`/masters/${id}/edit`);
    revalidatePath(`/masters/${id}/gantt`);
  }
}

async function hydrateMasters(opts?: { force?: boolean }) {
  await reloadSqlCollections(MASTER_SOT, { force: opts?.force ?? true });
}

const memberSchema = z.object({
  project_id: z.string().min(1),
  wbs_prefix: z.string().optional(),
});

function visibleMemberProjects(
  session: Parameters<typeof canViewProject>[0],
  masterId: string
) {
  return memberProjects(masterId).filter(({ project }) =>
    canViewProject(session, project.id)
  );
}

function canSeeMaster(
  session: Parameters<typeof canViewProject>[0],
  masterId: string
) {
  if (orgBypassesProjectMembership(session)) return true;
  return visibleMemberProjects(session, masterId).length > 0;
}

export async function listMastersAction() {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  await hydrateMasters();
  const rows = listMasters(session.org_id).filter((master) =>
    canSeeMaster(session, master.id)
  );
  return rows.map((master) => {
    const projects = visibleMemberProjects(session, master.id);
    const visibleIds = new Set(projects.map(({ project }) => project.id));
    const tasks = tasksForMaster(master.id).filter((t) =>
      visibleIds.has(t.project_id)
    );
    const kpis = projectKpis(tasks, baselineDatesFor(tasks));
    return {
      ...master,
      memberCount: projects.length,
      members: projects.map(({ project }) => ({
        id: project.id,
        code: project.code,
        name: project.name,
      })),
      health: kpis.health,
      pctComplete: kpis.pctComplete,
      pctCompleteExact: kpis.pctCompleteExact,
      taskCount: kpis.taskCount,
    };
  });
}

export async function getMasterFormAction(id?: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  await hydrateMasters({ force: true });
  const projects = filterVisibleProjects(
    session,
    listEligibleProjects(session.org_id)
  ).map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    status: p.status,
  }));
  if (!id) {
    return { master: null, members: [], projects };
  }
  const master = await resolveLiveMaster(id);
  if (!master || master.org_id !== session.org_id) return null;
  if (!canSeeMaster(session, id)) return null;
  return {
    master,
    members: listMasterMembers(id)
      .filter((m) => canViewProject(session, m.project_id))
      .map((m) => ({
        project_id: m.project_id,
        wbs_prefix: m.wbs_prefix ?? "",
      })),
    projects,
  };
}

export async function getMasterGanttAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  const resolved = await resolveLiveMaster(id);
  if (!resolved) return null;
  await hydrateMasters({ force: true });
  const master = getMaster(id);
  if (!master || master.org_id !== session.org_id) return null;
  if (!canSeeMaster(session, id)) return null;

  const groups = [];
  const allTasks = [];
  const allBaselines = [];
  const allMilestones = [];
  /** Split tasks' pieces (lib/schedule/segments.ts), by task id. */
  const allSegments: Awaited<ReturnType<typeof getGanttAction>>["segments"] = {};

  for (const { member, project } of visibleMemberProjects(session, id)) {
    const data = await getGanttAction(project.id, { fields: false });
    const tasks = filterTasksByWbsPrefix(data.tasks, member.wbs_prefix);
    const showProcurement =
      procurementEnabled(project) &&
      procurementOnSchedule(project) &&
      roleHasPermission(session.role_name, "procurement.view");
    const packages = showProcurement
      ? (await listProjectPackagesAction(project.id))
          .filter((p) => p.status !== "cancelled")
          .map((p) => ({
            id: p.id,
            title: p.title,
            method: p.method,
            status: p.status,
            task_id: p.task_id,
            phases: packagePhases(p.steps, PROCUREMENT_PHASES),
          }))
      : [];
    groups.push({
      projectId: project.id,
      code: project.code,
      name: project.name,
      status: project.status,
      packages,
    });
    allTasks.push(...tasks);
    for (const t of tasks) {
      const segs = data.segments[t.id];
      if (segs) allSegments[t.id] = segs;
    }
    allBaselines.push(...data.baselines);
    allMilestones.push(
      ...contractMilestones(getPrimaryContract(project.id)).map((m) => ({
        id: m.id,
        label: `${project.code} · ${m.label}`,
        date: m.date,
      }))
    );
  }

  const visibleTaskIds = new Set(allTasks.map((t) => t.id));
  const links = listInterfaceLinks(id).filter(
    (l) =>
      visibleTaskIds.has(l.pred_task_id) && visibleTaskIds.has(l.succ_task_id)
  );
  const calByProject = new Map<
    string,
    ReturnType<typeof memoTaskWorkCalendar>
  >();
  const contractDeadlines = contractDeadlineDates(allTasks);
  const cpm = computeMasterCpm(allTasks, links, (t) => {
    let calFor = calByProject.get(t.project_id);
    if (!calFor) {
      calFor = memoTaskWorkCalendar(t.project_id);
      calByProject.set(t.project_id, calFor);
    }
    return calFor(t.calendar_id);
  }, contractDeadlines);
  const overlay = computeInterfaceOverlay(allTasks, links);
  const kpis = projectKpis(allTasks, baselineDatesFor(allTasks));
  const projectIds = groups.map((g) => g.projectId);
  // Sent as peaks and weekly worst days (1.48.0): the master Gantt sent every
  // org-wide resource-day cell, unpacked.
  const overallocation = orgResourceOverallocation({
    tasks: allTasks,
    resources: listResourcesForProjects(projectIds),
    assignments: withTypedDays(listAssignmentsForProjects(projectIds), projectIds),
    calendars: overallocCalendars(),
  });
  return {
    master,
    groups,
    tasks: allTasks,
    cpm,
    contractDeadlines,
    baselines: allBaselines,
    contractMilestones: allMilestones,
    interfaceLinks: links,
    overlay,
    overallocation: packOverallocation(withoutDayCells(overallocation)),
    segments: allSegments,
    picker: interfacePickerTasks(id).filter((p) =>
      canViewProject(session, p.projectId)
    ),
    today: tzDateIso(),
    health: kpis.health,
    pctComplete: kpis.pctComplete,
    taskCount: kpis.taskCount,
  };
}

export async function createMasterAction(input: {
  name: string;
  description?: string;
  members: { project_id: string; wbs_prefix?: string }[];
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(200),
      description: z.string().max(2000).optional(),
      members: z.array(memberSchema),
    })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: "Name is required." };
  }
  const members = parsed.data.members.filter((m) =>
    canViewProject(session, m.project_id)
  );
  const master = createMaster({
    org_id: session.org_id,
    name: parsed.data.name,
    description: parsed.data.description,
    created_by: session.sub,
    members,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "master_schedule",
    entity_id: master.id,
    entity_label: master.name,
    after_data: {
      name: master.name,
      members: listMasterMembers(master.id).map((m) => m.project_id),
    },
  });
  revalidateMasters(master.id);
  if (!(await commitLiveMaster(master.id))) {
    return {
      ok: false as const,
      error:
        "Master was saved but peers are still catching up. Open Masters and click it — do not create it again.",
      master,
      openMastersList: true as const,
    };
  }
  return { ok: true as const, master: getMaster(master.id) ?? master };
}

export async function updateMasterAction(input: {
  id: string;
  name: string;
  description?: string;
  members: { project_id: string; wbs_prefix?: string }[];
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const parsed = z
    .object({
      id: z.string().min(1),
      name: z.string().trim().min(1).max(200),
      description: z.string().max(2000).optional(),
      members: z.array(memberSchema),
    })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: "Name is required." };
  }
  const current = getMaster(parsed.data.id);
  if (!current || current.org_id !== session.org_id || !canSeeMaster(session, current.id)) {
    return { ok: false as const, error: "Master not found." };
  }
  const master = updateMaster(parsed.data.id, {
    name: parsed.data.name,
    description: parsed.data.description ?? "",
  });
  if (!master) return { ok: false as const, error: "Master not found." };
  const hiddenMembers = listMasterMembers(master.id)
    .filter((m) => !canViewProject(session, m.project_id))
    .map((m) => ({
      project_id: m.project_id,
      wbs_prefix: m.wbs_prefix ?? undefined,
    }));
  const incoming = parsed.data.members.filter((m) =>
    canViewProject(session, m.project_id)
  );
  replaceMembers(master.id, session.org_id, [...hiddenMembers, ...incoming]);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "master_schedule",
    entity_id: master.id,
    entity_label: master.name,
    after_data: {
      name: master.name,
      members: listMasterMembers(master.id).map((m) => m.project_id),
    },
  });
  revalidateMasters(master.id);
  if (!(await commitLiveMaster(master.id))) {
    return {
      ok: false as const,
      error:
        "Membership was saved but peers are still catching up. Open Masters and open this master — do not add the same projects again.",
      master,
      openMastersList: true as const,
    };
  }
  return { ok: true as const, master: getMaster(master.id) ?? master };
}

export async function addMasterMemberAction(input: {
  masterId: string;
  projectId: string;
  wbs_prefix?: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const master = getMaster(input.masterId);
  if (!master || master.org_id !== session.org_id || !canSeeMaster(session, master.id)) {
    return { ok: false as const, error: "Master not found." };
  }
  if (!canViewProject(session, input.projectId)) {
    return { ok: false as const, error: "Project not found." };
  }
  const result = addMasterMember(
    input.masterId,
    input.projectId,
    input.wbs_prefix
  );
  if (!result.ok) {
    return {
      ok: false as const,
      error:
        result.error === "project_not_found"
          ? "Project not found."
          : "Master not found.",
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "master_schedule",
    entity_id: master.id,
    entity_label: master.name,
    project_id: input.projectId,
    after_data: { added: input.projectId },
  });
  revalidateMasters(master.id);
  await flushPersistence(null);
  return result;
}

export async function removeMasterMemberAction(input: {
  masterId: string;
  projectId: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const master = getMaster(input.masterId);
  if (!master || master.org_id !== session.org_id || !canSeeMaster(session, master.id)) {
    return { ok: false as const, error: "Master not found." };
  }
  if (!canViewProject(session, input.projectId)) {
    return { ok: false as const, error: "Project not found." };
  }
  removeMasterMember(input.masterId, input.projectId);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "master_schedule",
    entity_id: master.id,
    entity_label: master.name,
    project_id: input.projectId,
    after_data: { removed: input.projectId },
  });
  revalidateMasters(master.id);
  await flushPersistence(null);
  return { ok: true as const };
}

export async function addInterfaceLinkAction(input: {
  masterId: string;
  predTaskId: string;
  succTaskId: string;
  type: string;
  lag_days: number;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrateMasters();
  const parsed = z
    .object({
      masterId: z.string().min(1),
      predTaskId: z.string().min(1),
      succTaskId: z.string().min(1),
      type: z.enum(["FS", "SS", "FF", "SF"]),
      lag_days: z.number().int().min(-365).max(365),
    })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: "invalid", message: "Invalid interface link." };
  }
  const master = getMaster(parsed.data.masterId);
  if (!master || master.org_id !== session.org_id || !canSeeMaster(session, master.id)) {
    return { ok: false as const, error: "master_not_found", message: "Master not found." };
  }
  const ends = [parsed.data.predTaskId, parsed.data.succTaskId].map((id) => getTask(id));
  if (ends.some((t) => t && !canViewProject(session, t.project_id))) {
    return { ok: false as const, error: "not_found", message: "Task not found." };
  }
  const result = addInterfaceLink({
    master_id: parsed.data.masterId,
    pred_task_id: parsed.data.predTaskId,
    succ_task_id: parsed.data.succTaskId,
    type: parsed.data.type,
    lag_days: parsed.data.lag_days,
  });
  if (!result.ok) return result;
  await logAudit({
    session,
    org_id: session.org_id,
    action: result.created ? "create" : "update",
    entity_type: "master_interface_link",
    entity_id: result.link.id,
    entity_label: `${result.link.pred.title} ${result.link.label} ${result.link.succ.title}`,
    after_data: {
      master_id: master.id,
      pred: result.link.pred_task_id,
      succ: result.link.succ_task_id,
      type: result.link.type,
      lag_days: result.link.lag_days,
    },
  });
  revalidateMasters(master.id);
  await flushPersistence(null);
  return result;
}

export async function removeInterfaceLinkAction(input: {
  masterId: string;
  linkId: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrateMasters();
  const master = getMaster(input.masterId);
  if (!master || master.org_id !== session.org_id || !canSeeMaster(session, master.id)) {
    return { ok: false as const, error: "master_not_found", message: "Master not found." };
  }
  const before = listInterfaceLinks(master.id).find((l) => l.id === input.linkId);
  removeInterfaceLink(input.masterId, input.linkId);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "master_interface_link",
    entity_id: input.linkId,
    entity_label: before
      ? `${before.pred.title} ${before.label} ${before.succ.title}`
      : input.linkId,
  });
  revalidateMasters(master.id);
  await flushPersistence(null);
  return { ok: true as const };
}

export async function deleteMasterAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const master = getMaster(id);
  if (!master || master.org_id !== session.org_id || !canSeeMaster(session, master.id)) {
    return { ok: false as const, error: "Master not found." };
  }
  deleteMaster(id);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "master_schedule",
    entity_id: id,
    entity_label: master.name,
  });
  revalidateMasters();
  await flushPersistence(null);
  return { ok: true as const };
}
