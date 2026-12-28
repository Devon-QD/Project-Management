import type { HealthKeyRag } from "@/lib/schedule/progress";
import { projectKpis } from "@/lib/dashboard/kpis";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { dayToIso, rollupTasks } from "@/modules/schedule/gantt-model";
import { isAtRisk } from "@/modules/tasks/at-risk";
import type { Project, ProjectMember } from "@/modules/projects/store";
import { isManagingProjectRole } from "@/modules/projects/team-roles";
import type { RoadmapHorizon, Task } from "@/modules/tasks/store";
import { parseQuarterId } from "@/modules/roadmap/quarters";

export type RoadmapItemKind = "project" | "task";

export type RoadmapItem = {
  id: string;
  kind: RoadmapItemKind;
  project_id: string;
  project_code: string;
  project_name: string;
  title: string;
  roadmap_horizon: RoadmapHorizon | null;
  target_quarter: string | null;
  start_date: string | null;
  end_date: string | null;
  progress: number;
  /** Schedule health from linked/child tasks (or project KPIs). */
  health: HealthKeyRag;
  at_risk: boolean;
  owner_id: string | null;
  owner_name: string | null;
  /** Swimlane key — project id or owner id / "unassigned". */
  swimlane_project: string;
  swimlane_team: string;
  version: number;
  href: string;
  /** Hidden in stakeholder mode. */
  wbs_code: string | null;
  status: string;
  milestone: boolean;
};

function projectOwner(members: ProjectMember[]): {
  id: string | null;
  name: string | null;
} {
  const pm =
    members.find((m) => isManagingProjectRole(m.project_role)) ?? members[0];
  return pm
    ? { id: pm.user_id, name: pm.user_name }
    : { id: null, name: null };
}

function healthFromProjectRag(
  projectHealth: Project["health"],
  kpis: ReturnType<typeof projectKpis>
): HealthKeyRag {
  if (kpis.taskCount === 0) {
    if (projectHealth === "amber") return "amber";
    if (projectHealth === "red") return "red";
    return "na";
  }
  return kpis.health;
}

/** Org roadmap: one card per live project (SoT = projects row). */
export function projectRoadmapItems(
  projects: Project[],
  tasksByProject: Map<string, Task[]>,
  membersByProject: Map<string, ProjectMember[]>
): RoadmapItem[] {
  return projects
    .filter((p) => !p.deleted_at && p.status !== "cancelled")
    .map((p) => {
      const tasks = tasksByProject.get(p.id) ?? [];
      const kpis = projectKpis(tasks, baselineDatesFor(tasks));
      const owner = projectOwner(membersByProject.get(p.id) ?? []);
      const atRisk =
        tasks.some((t) => isAtRisk(t)) ||
        kpis.health === "amber" ||
        kpis.health === "red" ||
        p.health === "amber" ||
        p.health === "red";
      return {
        id: p.id,
        kind: "project" as const,
        project_id: p.id,
        project_code: p.code,
        project_name: p.name,
        title: p.name,
        roadmap_horizon: p.roadmap_horizon ?? null,
        target_quarter: parseQuarterId(p.target_quarter) ?? p.target_quarter ?? null,
        start_date: p.start_date,
        end_date: p.end_date,
        progress: kpis.pctComplete,
        health: healthFromProjectRag(p.health, kpis),
        at_risk: atRisk,
        owner_id: owner.id,
        owner_name: owner.name,
        swimlane_project: p.id,
        swimlane_team: owner.id ?? "unassigned",
        version: p.version,
        href: `/projects/${p.id}/roadmap`,
        wbs_code: null,
        status: p.status,
        milestone: false,
      };
    });
}

/**
 * Project roadmap: milestone tasks + any task already placed on the roadmap.
 * Progress rolls up from children when present.
 */
export function taskRoadmapItems(
  project: Project,
  stored: Task[]
): RoadmapItem[] {
  const tasks = withSummaryDates(stored);
  const rolled = rollupTasks(tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const placed = tasks.filter((t) => {
    if (t.deleted_at) return false;
    if (t.status === "cancelled" || t.status === "na") return false;
    if (t.milestone) return true;
    if (t.roadmap_horizon || t.target_quarter) return true;
    // Summary parents with children often act as roadmap epics.
    const kids = tasks.some((c) => c.parent_id === t.id && !c.deleted_at);
    return kids && Boolean(t.roadmap_horizon || t.target_quarter);
  });

  return placed.map((t) => {
    const roll = rolled.get(t.id);
    const progress = roll?.progress ?? t.progress;
    const span = roll?.span;
    const start = t.start_date ?? (span ? dayToIso(span.start) : null);
    const end = t.end_date ?? (span ? dayToIso(span.end) : null);
    const children = tasks.filter((c) => c.parent_id === t.id && !c.deleted_at);
    const atRisk = isAtRisk(t) || children.some((c) => isAtRisk(c));
    let health: HealthKeyRag = "green";
    if (atRisk) health = "amber";
    if (t.status === "blocked") health = "red";
    if (children.length) {
      const family = [t, ...descendants(t.id, byId)];
      const childKpis = projectKpis(family, baselineDatesFor(family));
      health = childKpis.health;
    }
    return {
      id: t.id,
      kind: "task" as const,
      project_id: project.id,
      project_code: project.code,
      project_name: project.name,
      title: t.title,
      roadmap_horizon: t.roadmap_horizon ?? null,
      target_quarter: parseQuarterId(t.target_quarter) ?? t.target_quarter ?? null,
      start_date: start,
      end_date: end,
      progress,
      health,
      at_risk: atRisk,
      owner_id: t.assignee_id,
      owner_name: t.assignee_name,
      swimlane_project: project.id,
      swimlane_team: t.assignee_id ?? "unassigned",
      version: t.version,
      href: `/projects/${project.id}/tasks?task=${t.id}`,
      wbs_code: t.wbs_code ?? null,
      status: t.status,
      milestone: Boolean(t.milestone),
    };
  });
}

function descendants(rootId: string, byId: Map<string, Task>): Task[] {
  const out: Task[] = [];
  const stack = [...byId.values()].filter((t) => t.parent_id === rootId);
  while (stack.length) {
    const t = stack.pop()!;
    out.push(t);
    for (const c of byId.values()) {
      if (c.parent_id === t.id) stack.push(c);
    }
  }
  return out;
}

export function groupBySwimlane(
  items: RoadmapItem[],
  swimlane: "none" | "project" | "team",
  labels: { project: Map<string, string>; team: Map<string, string> }
): { key: string; label: string; items: RoadmapItem[] }[] {
  if (swimlane === "none") {
    return [{ key: "all", label: "", items }];
  }
  const map = new Map<string, RoadmapItem[]>();
  for (const item of items) {
    const key =
      swimlane === "project" ? item.swimlane_project : item.swimlane_team;
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  const labelMap = swimlane === "project" ? labels.project : labels.team;
  return [...map.entries()]
    .map(([key, laneItems]) => ({
      key,
      label:
        labelMap.get(key) ??
        (key === "unassigned" ? "Unassigned" : key),
      items: laneItems,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const HORIZON_COLUMNS: {
  key: RoadmapHorizon | "backlog";
  label: string;
}[] = [
  { key: "now", label: "Now" },
  { key: "next", label: "Next" },
  { key: "later", label: "Later" },
  { key: "backlog", label: "Backlog" },
];

export function horizonBucket(
  horizon: RoadmapHorizon | null | undefined
): RoadmapHorizon | "backlog" {
  return horizon ?? "backlog";
}
