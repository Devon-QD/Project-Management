import { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";

export { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";


import { DEMO_ORG_ID } from "@/lib/permissions";

export type ProjectStatus =
  | "draft"
  | "active"
  | "on_hold"
  | "completed"
  | "cancelled";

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
  custom_fields: Record<string, string>;
  /** User id of the creator — own-scope delete. */
  created_by: string;
  version: number;
  deleted_at: string | null;
};

export type ProjectMember = {
  id: string;
  project_id: string;
  user_id: string;
  user_name: string;
  project_role: string;
};

export type CustomFieldDef = {
  id: string;
  key: string;
  label: string;
  field_type: string;
};

export type SavedView = {
  id: string;
  name: string;
  filters: { status?: ProjectStatus };
};

const TEMPLATES: ProjectTemplate[] = [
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
];

export function getTemplate(id: string | null | undefined) {
  if (!id) return null;
  return TEMPLATES.find((t) => t.id === id) ?? null;
}

export function isBlankTemplate(id: string | null | undefined) {
  return id === BLANK_TEMPLATE_ID;
}

const FIELD_DEFS: CustomFieldDef[] = [
  {
    id: "00000000-0000-4000-8000-000000000411",
    key: "contract_no",
    label: "Contract no.",
    field_type: "text",
  },
  {
    id: "00000000-0000-4000-8000-000000000412",
    key: "ward",
    label: "Ward / region",
    field_type: "text",
  },
];

/**
 * In-memory demo state must live on globalThis (string + Symbol.for).
 * Next.js can load this module once for RSC and again for each
 * "use server" action entry — module-level arrays would fork and
 * create would land in one bag while portfolio /projects still read
 * an empty one.
 */
type ProjectsMemory = {
  projects: Project[];
  members: ProjectMember[];
  codeSeq: number;
};

const PROJECTS_KEY = "__pmTuProjects";
const PROJECTS_SYMBOL = Symbol.for("pm-tu.projects");

type ProjectsGlobal = typeof globalThis & {
  [PROJECTS_KEY]?: ProjectsMemory;
  [PROJECTS_SYMBOL]?: ProjectsMemory;
};

function projectsMemory(): ProjectsMemory {
  const g = globalThis as ProjectsGlobal;
  const existing = g[PROJECTS_SYMBOL] ?? g[PROJECTS_KEY];
  if (existing) {
    g[PROJECTS_SYMBOL] = existing;
    g[PROJECTS_KEY] = existing;
    return existing;
  }
  const mem: ProjectsMemory = {
    projects: [],
    members: [],
    codeSeq: 1,
  };
  g[PROJECTS_SYMBOL] = mem;
  g[PROJECTS_KEY] = mem;
  return mem;
}

const savedViews: SavedView[] = [
  { id: "sv1", name: "Active", filters: { status: "active" } },
  { id: "sv2", name: "Drafts", filters: { status: "draft" } },
];

export function listTemplates() {
  return TEMPLATES;
}

export function listCustomFieldDefs() {
  return FIELD_DEFS;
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
        p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
    );
  }
  return rows;
}

export function getProject(id: string) {
  return (
    projectsMemory().projects.find((p) => p.id === id && !p.deleted_at) ?? null
  );
}

export function listProjectMembers(projectId: string) {
  return projectsMemory().members.filter((m) => m.project_id === projectId);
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
  custom_fields?: Record<string, string>;
  creator: { id: string; name: string };
}) {
  const mem = projectsMemory();
  const template = TEMPLATES.find((t) => t.id === input.template_id) ?? null;
  const code =
    input.code?.trim() ||
    `PRJ-${String(mem.codeSeq++).padStart(3, "0")}`;
  const project: Project = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    code,
    name: input.name.trim(),
    description: input.description?.trim() || template?.description || "",
    status: "active",
    client_company_id: input.client_company_id ?? null,
    template_id: template?.id ?? null,
    start_date: input.start_date ?? null,
    end_date: input.end_date ?? null,
    health: "green",
    custom_fields: input.custom_fields ?? {},
    created_by: input.creator.id,
    version: 1,
    deleted_at: null,
  };
  mem.projects.push(project);
  mem.members.push({
    id: crypto.randomUUID(),
    project_id: project.id,
    user_id: input.creator.id,
    user_name: input.creator.name,
    project_role: "pm",
  });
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
    ...input,
  };
  mem.members.push(row);
  return row;
}

/** Soft-delete — hidden from listProjects / getProject / portfolio. */
export function softDeleteProject(id: string) {
  const project = getProject(id);
  if (!project) return null;
  project.deleted_at = new Date().toISOString();
  project.version += 1;
  return project;
}

/** Seed helper used by Phase 1.16 */
export function _seedProject(project: Project, memberList: ProjectMember[]) {
  const mem = projectsMemory();
  mem.projects.push(project);
  mem.members.push(...memberList);
}
