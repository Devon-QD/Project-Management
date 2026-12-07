import {
  dismissLinkedNotices,
  dismissMemberNotices,
} from "@/modules/notifications/dismiss";
import { memberRemovalBlock } from "@/modules/projects/team-roles";
import type { SiteLocation } from "@/modules/projects/site-pin";
import type { ProjectCompletionSnapshot } from "@/modules/projects/complete";
import { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";
import { enteredProjectFieldDefs } from "@/modules/custom-fields/store";

export { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";

import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  nextSequence,
  persistentArray,
  SampleQaProjectError,
  skipDemoSeed,
  skipSampleQaProjectInsert,
  touch,
} from "@/lib/persistence/state";
function kickProjects() {
  touch("projects");
  touch("project_members");
}

export type ProjectStatus =
  "draft" | "active" | "on_hold" | "completed" | "cancelled";

/** Roadmap view bucket (Monday-style now/next/later). Null = unset. */
export type RoadmapHorizon = "now" | "next" | "later";

export type ProjectTemplate = {
  id: string;
  org_id: string;
  name: string;
  description: string;
  default_tasks: { title: string; duration_days: number }[];
};

export type Project = {
  id: string;
  org_id: string;
  code: string;
  name: string;
  description: string;
  status: ProjectStatus;
  client_company_id: string | null;
  template_id: string | null;
  start_date: string | null;
  end_date: string | null;
  health: "green" | "amber" | "red";
  /** When false, the procurement module is hidden for this project (data kept). */
  procurement_enabled?: boolean;
  /** When true (default), procurement packages show on the project Schedule Gantt. */
  procurement_on_schedule?: boolean;
  /** When true (default), new tasks get the next sibling outline WBS. */
  auto_wbs_numbering?: boolean;
  /**
   * When set, the project is hidden from the org procurement hub.
   * Packages and other procurement rows stay on the project.
   */
  procurement_hub_archived_at?: string | null;
  /** Frozen when status becomes completed. Photos/docs stay. */
  completed_at?: string | null;
  completion_snapshot?: ProjectCompletionSnapshot | null;
  custom_fields: Record<string, string>;
  /** Site street address for the dashboard map pin. */
  site_address?: string | null;
  site_lat?: number | null;
  site_lng?: number | null;
  /** Roadmap view: now | next | later | null. */
  roadmap_horizon?: RoadmapHorizon | null;
  target_quarter?: string | null;
  /**
   * How new tasks on this project are scheduled (1.23): "auto" follows
   * links and calendar; "manual" (or null) keeps dates where they are put.
   */
  default_schedule_mode?: "manual" | "auto" | null;
  /**
   * Part-day scheduling (1.25): the task panel offers start and finish
   * times, and durations and lags in hours. Off by default; an import with
   * times turns it on.
   */
  part_day_scheduling?: boolean | null;
  /**
   * Status date (1.35, Project › Status Date): the date progress is
   * measured to. Automatic scheduling resumes unfinished work after it,
   * earned value counts to it, and the Gantt draws it. Null = today.
   */
  status_date?: string | null;
  /**
   * Who keeps progress when a schedule update is matched in (1.49.0):
   * "file" takes the file's % complete and actual dates, "app" keeps what
   * is entered here (site updates). Null = not chosen yet (the import asks).
   */
  import_progress_from?: "file" | "app" | null;
  /** User id of the creator — own-scope delete. */
  created_by: string;
  version: number;
  deleted_at: string | null;
};

export type ProjectMember = {
  id: string;
  org_id?: string | null;
  project_id: string;
  user_id: string;
  user_name: string;
  project_role: string;
};

export {
  MANAGING_PROJECT_ROLE,
  PROJECT_ROLE_LABELS,
  PROJECT_TEAM_ROLES,
  isManagingProjectRole,
  isProjectTeamRole,
  managingMemberCount,
  memberRemovalBlock,
  projectRoleLabel,
} from "@/modules/projects/team-roles";
export type { ProjectTeamRole } from "@/modules/projects/team-roles";

export type { CustomFieldDef } from "@/modules/custom-fields/store";

export type SavedView = {
  id: string;
  name: string;
  filters: { status?: ProjectStatus };
};

const TEMPLATES: ProjectTemplate[] = persistentArray<ProjectTemplate>(
  "project_templates",
  () => [
    {
      id: "00000000-0000-4000-8000-000000000401",
      org_id: DEMO_ORG_ID,
      name: "Building renovation",
      description: "Standard fit-out / renovation WBS starter",
      default_tasks: [
        { title: "Mobilisation", duration_days: 5 },
        { title: "Strip-out", duration_days: 10 },
        { title: "Structural works", duration_days: 20 },
        { title: "MEP first fix", duration_days: 15 },
        { title: "Finishes", duration_days: 25 },
        { title: "Handover", duration_days: 5 },
      ],
    },
    {
      id: "00000000-0000-4000-8000-000000000402",
      org_id: DEMO_ORG_ID,
      name: "Civil works",
      description: "Roads / drainage starter",
      default_tasks: [
        { title: "Survey", duration_days: 7 },
        { title: "Earthworks", duration_days: 21 },
        { title: "Drainage", duration_days: 14 },
        { title: "Paving", duration_days: 14 },
      ],
    },
    {
      id: BLANK_TEMPLATE_ID,
      org_id: DEMO_ORG_ID,
      name: "Custom / blank",
      description: "No preset WBS — add your own tasks",
      default_tasks: [],
    },
  ]
);

export function getTemplate(id: string | null | undefined) {
  if (!id) return null;
  return TEMPLATES.find((t) => t.id === id) ?? null;
}

export function isBlankTemplate(id: string | null | undefined) {
  return id === BLANK_TEMPLATE_ID;
}

/** Picker hint for Custom / blank — not a real project description. */
export function isBlankTemplateHintDescription(
  description: string | null | undefined
) {
  const hint = getTemplate(BLANK_TEMPLATE_ID)?.description;
  if (!hint) return false;
  return (description ?? "").trim() === hint;
}

/**
 * Projects + members are DB-backed (see src/lib/persistence). The containers
 * are process-wide, so RSC and "use server" bundles share one instance.
 */
function projectsMemory() {
  return {
    projects: persistentArray<Project>("projects", () => []),
    members: persistentArray<ProjectMember>("project_members", () => []),
  };
}

const savedViews: SavedView[] = persistentArray<SavedView>(
  "saved_views",
  () => [
    { id: "sv1", name: "Active", filters: { status: "active" } },
    { id: "sv2", name: "Drafts", filters: { status: "draft" } },
    { id: "sv3", name: "Completed", filters: { status: "completed" } },
  ]
);

export function listTemplates() {
  return TEMPLATES;
}

/** Project fields people type in (wizard, overview). Formula fields are worked out, not typed. */
export function listCustomFieldDefs() {
  return enteredProjectFieldDefs();
}

export function listSavedViews() {
  return savedViews;
}

export function listProjects(filters?: { status?: ProjectStatus; q?: string }) {
  const { projects } = projectsMemory();
  let rows = projects.filter((p) => !p.deleted_at);
  if (filters?.status) rows = rows.filter((p) => p.status === filters.status);
  if (filters?.q) {
    const q = filters.q.toLowerCase();
    rows = rows.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.site_address ?? "").toLowerCase().includes(q)
    );
  }
  return rows;
}

export function getProject(id: string) {
  return (
    projectsMemory().projects.find((p) => p.id === id && !p.deleted_at) ?? null
  );
}

/** Write stored start/finish. No-op when both values are already the same. */
export function setProjectDates(
  id: string,
  dates: { start_date?: string | null; end_date?: string | null }
) {
  const project = getProject(id);
  if (!project) return null;
  const start =
    dates.start_date !== undefined ? dates.start_date : project.start_date;
  const end = dates.end_date !== undefined ? dates.end_date : project.end_date;
  if (start === project.start_date && end === project.end_date) return project;
  project.start_date = start;
  project.end_date = end;
  project.version += 1;
  kickProjects();
  return project;
}

/** Set the stored display name (compact header). Empty / whitespace is ignored. */
export function renameProject(id: string, name: string) {
  const project = getProject(id);
  const trimmed = name.trim().slice(0, 200);
  if (!project || !trimmed) return null;
  if (project.name === trimmed) return project;
  project.name = trimmed;
  project.version += 1;
  kickProjects();
  return project;
}

export function listProjectMembers(projectId: string) {
  return projectsMemory().members.filter((m) => m.project_id === projectId);
}

export function listProjectMembershipsForUser(userId: string) {
  return projectsMemory().members.filter((m) => m.user_id === userId);
}

/** Keep denormalized member labels in sync when an admin renames a user. */
export function renameProjectMemberDisplayNames(
  userId: string,
  full_name: string
) {
  let updated = 0;
  for (const member of projectsMemory().members) {
    if (member.user_id === userId && member.user_name !== full_name) {
      member.user_name = full_name;
      updated += 1;
    }
  }
  if (updated) kickProjects();
  return updated;
}

export function createProjectFromWizard(input: {
  org_id: string;
  name: string;
  code?: string;
  description?: string;
  client_company_id?: string | null;
  template_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  procurement_enabled?: boolean;
  custom_fields?: Record<string, string>;
  site_address?: string | null;
  site_lat?: number | null;
  site_lng?: number | null;
  creator: { id: string; name: string };
}) {
  const mem = projectsMemory();
  const template = TEMPLATES.find((t) => t.id === input.template_id) ?? null;
  const code =
    input.code?.trim() ||
    `PRJ-${String(nextSequence("project.code")).padStart(3, "0")}`;
  if (skipSampleQaProjectInsert(code)) {
    throw new SampleQaProjectError(code);
  }
  // Blank template description is a picker hint ("No preset WBS…"), not a
  // project description — never copy it onto imports / blank projects.
  const description =
    input.description?.trim() ||
    (template && !isBlankTemplate(template.id) ? template.description : "") ||
    "";
  const project: Project = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    code,
    name: input.name.trim(),
    description,
    status: "active",
    client_company_id: input.client_company_id ?? null,
    template_id: template?.id ?? null,
    start_date: input.start_date ?? null,
    end_date: input.end_date ?? null,
    health: "green",
    procurement_enabled:
      input.procurement_enabled === undefined
        ? true
        : input.procurement_enabled,
    procurement_on_schedule: true,
    auto_wbs_numbering: true,
    procurement_hub_archived_at: null,
    completed_at: null,
    completion_snapshot: null,
    custom_fields: input.custom_fields ?? {},
    site_address: input.site_address ?? null,
    site_lat: input.site_lat ?? null,
    site_lng: input.site_lng ?? null,
    roadmap_horizon: null,
    target_quarter: null,
    created_by: input.creator.id,
    version: 1,
    deleted_at: null,
  };
  mem.projects.push(project);
  mem.members.push({
    id: crypto.randomUUID(),
    org_id: project.org_id,
    project_id: project.id,
    user_id: input.creator.id,
    user_name: input.creator.name,
    project_role: "pm",
  });
  kickProjects();
  return { project, templateTasks: template?.default_tasks ?? [] };
}

export function addProjectMember(input: {
  project_id: string;
  user_id: string;
  user_name: string;
  project_role: string;
}) {
  const mem = projectsMemory();
  const existing = mem.members.find(
    (m) => m.project_id === input.project_id && m.user_id === input.user_id
  );
  if (existing) return existing;
  const row: ProjectMember = {
    id: crypto.randomUUID(),
    org_id: mem.projects.find((p) => p.id === input.project_id)?.org_id ?? null,
    ...input,
  };
  mem.members.push(row);
  kickProjects();
  return row;
}

export function getProjectMember(projectId: string, memberId: string) {
  return (
    projectsMemory().members.find(
      (m) => m.id === memberId && m.project_id === projectId
    ) ?? null
  );
}

export function removeProjectMember(
  projectId: string,
  memberId: string
):
  | { ok: true; member: ProjectMember }
  | { ok: false; error: string; code: "not_found" | "last_pm" } {
  const mem = projectsMemory();
  const idx = mem.members.findIndex(
    (m) => m.id === memberId && m.project_id === projectId
  );
  if (idx < 0) {
    return { ok: false, error: "Member not found.", code: "not_found" };
  }
  const member = mem.members[idx]!;
  if (
    memberRemovalBlock(member, listProjectMembers(projectId)) === "last_pm"
  ) {
    return {
      ok: false,
      error:
        "Cannot remove the last project manager. Assign another PM first.",
      code: "last_pm",
    };
  }
  mem.members.splice(idx, 1);
  kickProjects();
  dismissMemberNotices(member.user_id, projectId);
  return { ok: true, member };
}

export function procurementOnSchedule(project: Project | null | undefined) {
  return project?.procurement_on_schedule !== false;
}

/** Default on — missing/null is treated as enabled. */
export function autoWbsNumberingEnabled(project: Project | null | undefined) {
  return project?.auto_wbs_numbering !== false;
}

export function setAutoWbsNumbering(projectId: string, enabled: boolean) {
  const project = getProject(projectId);
  if (!project) return null;
  project.auto_wbs_numbering = enabled;
  project.version += 1;
  kickProjects();
  return project;
}

/** Part-day scheduling (1.25): task times and hour durations; off by default. */
export function setPartDayScheduling(projectId: string, enabled: boolean) {
  const project = getProject(projectId);
  if (!project) return null;
  project.part_day_scheduling = enabled;
  project.version += 1;
  kickProjects();
  return project;
}

/** The project's status date (1.35); null = today. */
export function setProjectStatusDate(projectId: string, date: string | null) {
  const project = getProject(projectId);
  if (!project) return null;
  project.status_date = date ? date.slice(0, 10) : null;
  project.version += 1;
  kickProjects();
  return project;
}

/** Who keeps progress on schedule updates (1.49.0); saved by the import. */
export function setImportProgressFrom(projectId: string, from: "file" | "app") {
  const project = getProject(projectId);
  if (!project) return null;
  if (project.import_progress_from === from) return project;
  project.import_progress_from = from;
  project.version += 1;
  kickProjects();
  return project;
}

/** How new tasks on the project are scheduled (1.23); null reads as manual. */
export function setDefaultScheduleMode(projectId: string, mode: "manual" | "auto") {
  const project = getProject(projectId);
  if (!project) return null;
  project.default_schedule_mode = mode;
  project.version += 1;
  kickProjects();
  return project;
}

/** Roadmap placement — same project row (no copied roadmap entities). */
export function setProjectRoadmap(
  projectId: string,
  patch: {
    roadmap_horizon?: RoadmapHorizon | null;
    target_quarter?: string | null;
  },
  expectedVersion?: number
):
  | { ok: true; project: Project }
  | { ok: false; error: "not_found" | "conflict"; project?: Project } {
  const project = getProject(projectId);
  if (!project) return { ok: false, error: "not_found" };
  if (
    expectedVersion !== undefined &&
    expectedVersion !== null &&
    project.version !== expectedVersion
  ) {
    return { ok: false, error: "conflict", project };
  }
  if (patch.roadmap_horizon !== undefined) {
    project.roadmap_horizon = patch.roadmap_horizon;
  }
  if (patch.target_quarter !== undefined) {
    project.target_quarter = patch.target_quarter;
  }
  project.version += 1;
  kickProjects();
  return { ok: true, project };
}

export function setProjectSite(projectId: string, site: SiteLocation) {
  const project = getProject(projectId);
  if (!project) return null;
  project.site_address = site.site_address;
  project.site_lat = site.site_lat;
  project.site_lng = site.site_lng;
  project.version += 1;
  kickProjects();
  return project;
}

export function setProcurementEnabled(projectId: string, enabled: boolean) {
  const project = getProject(projectId);
  if (!project) return null;
  project.procurement_enabled = enabled;
  if (enabled && project.procurement_on_schedule == null) {
    project.procurement_on_schedule = true;
  }
  project.version += 1;
  kickProjects();
  return project;
}

export function setProcurementOnSchedule(projectId: string, enabled: boolean) {
  const project = getProject(projectId);
  if (!project) return null;
  project.procurement_on_schedule = enabled;
  project.version += 1;
  kickProjects();
  return project;
}

/** Hide from the org procurement hub. Does not delete packages or POs. */
export function archiveProcurementHub(projectId: string) {
  const project = getProject(projectId);
  if (!project) return null;
  project.procurement_hub_archived_at = new Date().toISOString();
  project.version += 1;
  kickProjects();
  return project;
}

/** Return a project to the org procurement hub. */
export function unarchiveProcurementHub(projectId: string) {
  const project = getProject(projectId);
  if (!project) return null;
  project.procurement_hub_archived_at = null;
  project.version += 1;
  kickProjects();
  return project;
}

/** Soft-delete — hidden from listProjects / getProject / portfolio. */
export function softDeleteProject(id: string) {
  const project = getProject(id);
  if (!project) return null;
  project.deleted_at = new Date().toISOString();
  project.version += 1;
  kickProjects();
  dismissLinkedNotices({
    entityType: "project",
    entityId: id,
    projectId: id,
  });
  return project;
}

/** Seed helper used by Phase 1.16. No-op on a live database. */
export function _seedProject(project: Project, memberList: ProjectMember[]) {
  if (skipDemoSeed("demo.projects")) return;
  if (skipSampleQaProjectInsert(project.code)) return;
  const mem = projectsMemory();
  if (mem.projects.some((p) => p.id === project.id)) return;
  mem.projects.push(project);
  mem.members.push(
    ...memberList.filter((m) => !mem.members.some((x) => x.id === m.id))
  );
  kickProjects();
}
