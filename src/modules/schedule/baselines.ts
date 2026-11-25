import { randomUUID } from "node:crypto";

import type { Task } from "@/modules/tasks/store";

export type Baseline = {
  id: string;
  project_id: string;
  name: string;
  created_at: string;
  tasks: { id: string; start_date: string | null; end_date: string | null }[];
};

const baselines: Baseline[] = [];

export function createBaseline(projectId: string, name: string, tasks: Task[]) {
  const row: Baseline = {
    id: randomUUID(),
    project_id: projectId,
    name,
    created_at: new Date().toISOString(),
    tasks: tasks.map((t) => ({
      id: t.id,
      start_date: t.start_date,
      end_date: t.end_date,
    })),
  };
  baselines.push(row);
  return row;
}

export function listBaselines(projectId: string) {
  return baselines.filter((b) => b.project_id === projectId);
}
