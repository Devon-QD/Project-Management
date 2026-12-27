import { persistentArray, touch } from "@/lib/persistence/state";
import { getProject, listProjects } from "@/modules/projects/store";
import { filterTasksByWbsPrefix } from "@/modules/schedule/gantt-model";
import {
  asInterfaceType,
  cyclePathMessage,
  interfaceLabel,
  interfaceWouldCycle,
  type InterfaceEnd,
  type InterfaceLinkView,
  type MasterInterfaceLink,
} from "@/modules/schedule/interface-links";
import {
  getTask,
  groupTasksByProject,
  listAllTasks,
  listTasks,
} from "@/modules/tasks/store";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

export type MasterSchedule = {
  id: string;
  org_id: string;
  name: string;
  description: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  version: number;
};

export type MasterScheduleMember = {
  id: string;
  org_id?: string | null;
  master_id: string;
  project_id: string;
  wbs_prefix: string | null;
  position: number;
};

export type { InterfaceEnd, InterfaceLinkView, MasterInterfaceLink };

const masters: MasterSchedule[] = persistentArray<MasterSchedule>(
  "master_schedules",
  () => []
);
const members: MasterScheduleMember[] = persistentArray<MasterScheduleMember>(
  "master_schedule_members",
  () => []
);
const interfaceLinks: MasterInterfaceLink[] = persistentArray<MasterInterfaceLink>(
  "master_interface_links",
  () => []
);

function kickMasters() {
  touch("master_schedules");
  touch("master_schedule_members");
  touch("master_interface_links");
}

function nowIso() {
  return new Date().toISOString();
}

function normalisePrefix(prefix?: string | null) {
  const p = prefix?.trim() ?? "";
  return p.length ? p : null;
}

export function listMasters(orgId?: string) {
  return masters
    .filter((m) => !orgId || m.org_id === orgId)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function getMaster(id: string) {
  return masters.find((m) => m.id === id) ?? null;
}

export function getInterfaceLink(id: string) {
  return interfaceLinks.find((l) => l.id === id) ?? null;
}

export function listMasterMembers(masterId: string) {
  return members
    .filter((m) => m.master_id === masterId)
    .slice()
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

export function listMastersForProject(projectId: string) {
  const ids = new Set(
    members.filter((m) => m.project_id === projectId).map((m) => m.master_id)
  );
  return masters.filter((m) => ids.has(m.id));
}

export function createMaster(input: {
  org_id: string;
  name: string;
  description?: string;
  created_by: string;
  members?: { project_id: string; wbs_prefix?: string | null }[];
}) {
  const name = input.name.trim();
  if (!name) throw new Error("name_required");
  const ts = nowIso();
  const row: MasterSchedule = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    name: name.slice(0, 200),
    description: (input.description ?? "").trim().slice(0, 2000),
    created_by: input.created_by,
    created_at: ts,
    updated_at: ts,
    version: 1,
  };
  masters.push(row);
  if (input.members?.length) {
    replaceMembers(row.id, input.org_id, input.members);
  } else {
    kickMasters();
  }
  return row;
}

export function updateMaster(
  id: string,
  patch: { name?: string; description?: string }
) {
  const row = getMaster(id);
  if (!row) return null;
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error("name_required");
    row.name = name.slice(0, 200);
  }
  if (patch.description !== undefined) {
    row.description = patch.description.trim().slice(0, 2000);
  }
  row.updated_at = nowIso();
  row.version += 1;
  kickMasters();
  return row;
}

function nextPosition(masterId: string) {
  const current = listMasterMembers(masterId);
  return current.length ? Math.max(...current.map((m) => m.position)) + 1 : 0;
}

export function addMasterMember(
  masterId: string,
  projectId: string,
  wbsPrefix?: string | null
) {
  const master = getMaster(masterId);
  if (!master) return { ok: false as const, error: "master_not_found" };
  const project = getProject(projectId);
  if (!project || project.org_id !== master.org_id) {
    return { ok: false as const, error: "project_not_found" };
  }
  const existing = members.find(
    (m) => m.master_id === masterId && m.project_id === projectId
  );
  if (existing) {
    existing.wbs_prefix = normalisePrefix(wbsPrefix);
    master.updated_at = nowIso();
    master.version += 1;
    kickMasters();
    return { ok: true as const, member: existing, created: false };
  }
  const member: MasterScheduleMember = {
    id: crypto.randomUUID(),
    org_id: master.org_id,
    master_id: masterId,
    project_id: projectId,
    wbs_prefix: normalisePrefix(wbsPrefix),
    position: nextPosition(masterId),
  };
  members.push(member);
  master.updated_at = nowIso();
  master.version += 1;
  kickMasters();
  return { ok: true as const, member, created: true };
}

export function removeMasterMember(masterId: string, projectId: string) {
  const i = members.findIndex(
    (m) => m.master_id === masterId && m.project_id === projectId
  );
  if (i < 0) return false;
  dropInterfaceLinksForProject(masterId, projectId);
  members.splice(i, 1);
  const master = getMaster(masterId);
  if (master) {
    master.updated_at = nowIso();
    master.version += 1;
  }
  kickMasters();
  return true;
}

export function replaceMembers(
  masterId: string,
  orgId: string,
  next: { project_id: string; wbs_prefix?: string | null }[]
) {
  const master = getMaster(masterId);
  if (!master || master.org_id !== orgId) return null;
  const seen = new Set<string>();
  const wanted: { project_id: string; wbs_prefix: string | null }[] = [];
  for (const item of next) {
    if (seen.has(item.project_id)) continue;
    const project = getProject(item.project_id);
    if (!project || project.org_id !== orgId) continue;
    seen.add(item.project_id);
    wanted.push({
      project_id: item.project_id,
      wbs_prefix: normalisePrefix(item.wbs_prefix),
    });
  }
  const keep = new Set(wanted.map((w) => w.project_id));
  for (let i = members.length - 1; i >= 0; i--) {
    if (members[i]!.master_id === masterId && !keep.has(members[i]!.project_id)) {
      dropInterfaceLinksForProject(masterId, members[i]!.project_id);
      members.splice(i, 1);
    }
  }
  wanted.forEach((item, position) => {
    const existing = members.find(
      (m) => m.master_id === masterId && m.project_id === item.project_id
    );
    if (existing) {
      existing.wbs_prefix = item.wbs_prefix;
      existing.position = position;
      return;
    }
    members.push({
      id: crypto.randomUUID(),
      org_id: orgId,
      master_id: masterId,
      project_id: item.project_id,
      wbs_prefix: item.wbs_prefix,
      position,
    });
  });
  master.updated_at = nowIso();
  master.version += 1;
  kickMasters();
  return listMasterMembers(masterId);
}

/** Drop the master view. Member projects and their tasks stay. */
export function deleteMaster(id: string) {
  const i = masters.findIndex((m) => m.id === id);
  if (i < 0) return false;
  for (let j = members.length - 1; j >= 0; j--) {
    if (members[j]!.master_id === id) members.splice(j, 1);
  }
  const linkIds: string[] = [];
  for (let j = interfaceLinks.length - 1; j >= 0; j--) {
    if (interfaceLinks[j]!.master_id === id) {
      linkIds.push(interfaceLinks[j]!.id);
      interfaceLinks.splice(j, 1);
    }
  }
  masters.splice(i, 1);
  kickMasters();
  dismissLinkedNotices({ entityType: "master_schedule", entityId: id });
  for (const linkId of linkIds) {
    dismissLinkedNotices({
      entityType: "master_interface_link",
      entityId: linkId,
    });
  }
  return true;
}

export function memberProjects(masterId: string) {
  return listMasterMembers(masterId)
    .map((m) => {
      const project = getProject(m.project_id);
      if (!project) return null;
      return { member: m, project };
    })
    .filter(
      (row): row is { member: MasterScheduleMember; project: NonNullable<ReturnType<typeof getProject>> } =>
        row !== null
    );
}

export function tasksForMaster(masterId: string) {
  const rows = memberProjects(masterId);
  if (rows.length <= 1) {
    return rows.flatMap(({ member, project }) =>
      filterTasksByWbsPrefix(listTasks(project.id), member.wbs_prefix)
    );
  }
  const byProject = groupTasksByProject(listAllTasks());
  return rows.flatMap(({ member, project }) =>
    filterTasksByWbsPrefix(byProject.get(project.id) ?? [], member.wbs_prefix)
  );
}

/** Live org projects that can be added (no demo insert). */
export function listEligibleProjects(orgId: string) {
  return listProjects().filter((p) => p.org_id === orgId);
}

export function taskCount() {
  return listAllTasks().length;
}

function dropInterfaceLinksForProject(masterId: string, projectId: string) {
  const ids = new Set(listTasks(projectId).map((t) => t.id));
  for (let i = interfaceLinks.length - 1; i >= 0; i--) {
    const row = interfaceLinks[i]!;
    if (row.master_id !== masterId) continue;
    if (ids.has(row.pred_task_id) || ids.has(row.succ_task_id)) {
      interfaceLinks.splice(i, 1);
    }
  }
  touch("master_interface_links");
}

function memberProjectIds(masterId: string) {
  return new Set(listMasterMembers(masterId).map((m) => m.project_id));
}

function interfaceEnd(task: NonNullable<ReturnType<typeof getTask>>): InterfaceEnd | null {
  const project = getProject(task.project_id);
  if (!project) return null;
  return {
    id: task.id,
    title: task.title,
    wbs: task.wbs_code ?? null,
    project_id: project.id,
    project_code: project.code,
    project_name: project.name,
    start: task.start_date,
    end: task.end_date,
  };
}

function toView(row: MasterInterfaceLink): InterfaceLinkView | null {
  const predTask = getTask(row.pred_task_id);
  const succTask = getTask(row.succ_task_id);
  if (!predTask || !succTask) return null;
  const pred = interfaceEnd(predTask);
  const succ = interfaceEnd(succTask);
  if (!pred || !succ) return null;
  return {
    ...row,
    type: asInterfaceType(row.type),
    pred,
    succ,
    label: interfaceLabel(row),
  };
}

export function listInterfaceLinks(masterId: string): InterfaceLinkView[] {
  return interfaceLinks
    .filter((l) => l.master_id === masterId)
    .map(toView)
    .filter((v): v is InterfaceLinkView => v !== null)
    .sort(
      (a, b) =>
        a.pred.project_code.localeCompare(b.pred.project_code) ||
        a.pred.title.localeCompare(b.pred.title) ||
        a.succ.title.localeCompare(b.succ.title)
    );
}

export function listInterfaceLinksForProject(projectId: string): InterfaceLinkView[] {
  const masterIds = new Set(
    members.filter((m) => m.project_id === projectId).map((m) => m.master_id)
  );
  return interfaceLinks
    .filter((l) => masterIds.has(l.master_id))
    .map(toView)
    .filter((v): v is InterfaceLinkView => v !== null)
    .filter(
      (v) => v.pred.project_id === projectId || v.succ.project_id === projectId
    )
    .sort(
      (a, b) =>
        a.pred.project_code.localeCompare(b.pred.project_code) ||
        a.pred.title.localeCompare(b.pred.title)
    );
}

export type AddInterfaceResult =
  | { ok: true; link: InterfaceLinkView; created: boolean }
  | { ok: false; error: string; message: string };

export function addInterfaceLink(input: {
  master_id: string;
  pred_task_id: string;
  succ_task_id: string;
  type?: string;
  lag_days?: number;
}): AddInterfaceResult {
  const master = getMaster(input.master_id);
  if (!master) {
    return { ok: false, error: "master_not_found", message: "Master not found." };
  }
  const pred = getTask(input.pred_task_id);
  const succ = getTask(input.succ_task_id);
  if (!pred || !succ) {
    return { ok: false, error: "task_not_found", message: "Task not found." };
  }
  const membersOf = memberProjectIds(input.master_id);
  if (!membersOf.has(pred.project_id) || !membersOf.has(succ.project_id)) {
    return {
      ok: false,
      error: "not_member",
      message: "Both tasks must belong to member projects.",
    };
  }
  if (pred.project_id === succ.project_id) {
    return {
      ok: false,
      error: "same_project",
      message:
        "Interface links are between different member projects. Use the task’s predecessor list for same-project links.",
    };
  }
  const type = asInterfaceType(input.type);
  const lag = Number.isFinite(input.lag_days)
    ? Math.trunc(input.lag_days as number)
    : 0;
  const existing = interfaceLinks.find(
    (l) =>
      l.master_id === input.master_id &&
      l.pred_task_id === pred.id &&
      l.succ_task_id === succ.id
  );
  const others = interfaceLinks.filter(
    (l) => l.master_id === input.master_id && l.id !== existing?.id
  );
  const graphTasks = tasksForMaster(input.master_id);
  if (interfaceWouldCycle(graphTasks, others, succ.id, pred.id)) {
    const codeOf = (taskId: string) => {
      const t = getTask(taskId);
      if (!t) return "";
      return getProject(t.project_id)?.code ?? "";
    };
    return {
      ok: false,
      error: "cycle",
      message:
        cyclePathMessage(graphTasks, others, succ.id, pred.id, codeOf) ??
        "Circular interface.",
    };
  }
  if (existing) {
    existing.type = type;
    existing.lag_days = lag;
    master.updated_at = nowIso();
    master.version += 1;
    kickMasters();
    const view = toView(existing);
    if (!view) {
      return { ok: false, error: "task_not_found", message: "Task not found." };
    }
    return { ok: true, link: view, created: false };
  }
  const row: MasterInterfaceLink = {
    id: crypto.randomUUID(),
    org_id: master.org_id,
    master_id: input.master_id,
    pred_task_id: pred.id,
    succ_task_id: succ.id,
    type,
    lag_days: lag,
  };
  interfaceLinks.push(row);
  master.updated_at = nowIso();
  master.version += 1;
  kickMasters();
  const view = toView(row);
  if (!view) {
    return { ok: false, error: "task_not_found", message: "Task not found." };
  }
  return { ok: true, link: view, created: true };
}

export function removeInterfaceLink(masterId: string, linkId: string) {
  const i = interfaceLinks.findIndex(
    (l) => l.id === linkId && l.master_id === masterId
  );
  if (i < 0) return false;
  interfaceLinks.splice(i, 1);
  const master = getMaster(masterId);
  if (master) {
    master.updated_at = nowIso();
    master.version += 1;
  }
  kickMasters();
  dismissLinkedNotices({
    entityType: "master_interface_link",
    entityId: linkId,
  });
  return true;
}

/** Pickable leaves + dated tasks for the add-link UI (no copies). */
export function interfacePickerTasks(masterId: string) {
  return memberProjects(masterId).map(({ project, member }) => {
    const tasks = filterTasksByWbsPrefix(listTasks(project.id), member.wbs_prefix)
      .filter(
        (t) =>
          t.status !== "cancelled" &&
          t.status !== "na" &&
          Boolean(t.start_date || t.end_date)
      )
      .map((t) => ({
        id: t.id,
        title: t.title,
        wbs: t.wbs_code ?? null,
        start: t.start_date,
        end: t.end_date,
        parent_id: t.parent_id,
      }));
    return {
      projectId: project.id,
      code: project.code,
      name: project.name,
      tasks,
    };
  });
}

