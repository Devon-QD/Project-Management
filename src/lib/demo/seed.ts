import { DEMO_ORG_ID } from "@/lib/permissions";
import { LOCAL_USERS } from "@/lib/auth/local-users";
import {
  _seedProject,
  getProject,
  type Project,
  type ProjectMember,
} from "@/modules/projects/store";
import { _seedTasks, type Task } from "@/modules/tasks/store";

const DEMO_PROJECT_ID = "00000000-0000-4000-8000-000000000501";

let seeded = false;

/** Idempotent local demo seed for Phase 1.16 / E2E. */
export function ensureDemoSeed() {
  if (seeded || getProject(DEMO_PROJECT_ID)) {
    seeded = true;
    return DEMO_PROJECT_ID;
  }

  const pm = LOCAL_USERS.find((u) => u.role_name === "Project Manager")!;
  const site = LOCAL_USERS.find((u) => u.role_name === "Site Staff")!;

  const project: Project = {
    id: DEMO_PROJECT_ID,
    org_id: DEMO_ORG_ID,
    code: "CHAG-01",
    name: "Chaguaramas Jetty Upgrade",
    description: "Demo renovation for Phase 1 acceptance.",
    status: "active",
    client_company_id: "00000000-0000-4000-8000-000000000301",
    template_id: "00000000-0000-4000-8000-000000000401",
    start_date: "2026-01-06",
    end_date: "2026-04-30",
    health: "green",
    custom_fields: { contract_no: "CDA-2026-01", ward: "Diego Martin" },
    version: 1,
    deleted_at: null,
  };

  const members: ProjectMember[] = [
    {
      id: "00000000-0000-4000-8000-000000000511",
      project_id: DEMO_PROJECT_ID,
      user_id: pm.id,
      user_name: pm.full_name,
      project_role: "pm",
    },
    {
      id: "00000000-0000-4000-8000-000000000512",
      project_id: DEMO_PROJECT_ID,
      user_id: site.id,
      user_name: site.full_name,
      project_role: "member",
    },
  ];

  const taskDefs: {
    title: string;
    start: string;
    end: string;
    status: Task["status"];
    progress: number;
  }[] = [
    {
      title: "Mobilisation",
      start: "2026-01-06",
      end: "2026-01-10",
      status: "done",
      progress: 100,
    },
    {
      title: "Strip-out",
      start: "2026-01-11",
      end: "2026-01-24",
      status: "in_progress",
      progress: 40,
    },
    {
      title: "Structural works",
      start: "2026-01-25",
      end: "2026-02-20",
      status: "todo",
      progress: 0,
    },
    {
      title: "MEP first fix",
      start: "2026-02-21",
      end: "2026-03-10",
      status: "todo",
      progress: 0,
    },
    {
      title: "Finishes",
      start: "2026-03-11",
      end: "2026-04-10",
      status: "todo",
      progress: 0,
    },
    {
      title: "Handover",
      start: "2026-04-11",
      end: "2026-04-30",
      status: "todo",
      progress: 0,
    },
  ];

  const tasks: Task[] = [];
  for (let i = 0; i < taskDefs.length; i++) {
    const def = taskDefs[i]!;
    tasks.push({
      id: `00000000-0000-4000-8000-00000000052${i}`,
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: def.title,
      description: "",
      status: def.status,
      priority: "medium",
      assignee_id: i === 1 ? site.id : pm.id,
      assignee_name: i === 1 ? site.full_name : pm.full_name,
      start_date: def.start,
      end_date: def.end,
      progress: def.progress,
      parent_id: null,
      depends_on: i > 0 ? [tasks[i - 1]!.id] : [],
      checklist: [],
      version: 1,
      deleted_at: null,
      updated_at: new Date().toISOString(),
    });
  }

  _seedProject(project, members);
  _seedTasks(tasks);
  seeded = true;
  return DEMO_PROJECT_ID;
}

export { DEMO_PROJECT_ID };
