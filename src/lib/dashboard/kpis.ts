import type { Project } from "@/modules/projects/store";
import type { Task } from "@/modules/tasks/store";

export type ProjectHealthKpis = {
  taskCount: number;
  doneCount: number;
  inProgressCount: number;
  blockedCount: number;
  pctComplete: number;
  health: "green" | "amber" | "red";
};

export function projectKpis(tasks: Task[]): ProjectHealthKpis {
  const taskCount = tasks.length;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const inProgressCount = tasks.filter((t) => t.status === "in_progress").length;
  const blockedCount = tasks.filter((t) => t.status === "blocked").length;
  const pctComplete =
    taskCount === 0
      ? 0
      : Math.round(
          tasks.reduce((sum, t) => sum + t.progress, 0) / taskCount
        );
  let health: ProjectHealthKpis["health"] = "green";
  if (blockedCount > 0 || pctComplete < 25) health = "amber";
  if (blockedCount >= 2 || pctComplete < 10) health = "red";
  return {
    taskCount,
    doneCount,
    inProgressCount,
    blockedCount,
    pctComplete,
    health,
  };
}

/** Simple cumulative S-curve from task end dates + progress. */
export function sCurvePoints(tasks: Task[]): { date: string; planned: number; actual: number }[] {
  if (!tasks.length) return [];
  const dates = [
    ...new Set(
      tasks
        .flatMap((t) => [t.start_date, t.end_date])
        .filter(Boolean) as string[]
    ),
  ].sort();
  const total = tasks.length || 1;
  return dates.map((date, i) => {
    const planned = Math.round(((i + 1) / dates.length) * 100);
    const actual = Math.round(
      (tasks.filter((t) => t.end_date && t.end_date <= date && t.status === "done")
        .length /
        total) *
        100
    );
    return { date, planned, actual };
  });
}

export function portfolioSummary(projects: Project[], tasksByProject: Map<string, Task[]>) {
  return projects.map((p) => {
    const kpis = projectKpis(tasksByProject.get(p.id) ?? []);
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      status: p.status,
      ...kpis,
    };
  });
}
