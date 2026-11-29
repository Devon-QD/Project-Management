import { randomUUID } from "node:crypto";

import { persistentArray } from "@/lib/persistence/state";
import type { Task } from "@/modules/tasks/store";

export type Baseline = {
  id: string;
  org_id?: string | null;
  project_id: string;
  name: string;
  created_at: string;
  kind?: "manual" | "contract_programme" | "eot" | null;
  contract_id?: string | null;
  tasks: { id: string; start_date: string | null; end_date: string | null }[];
};

const baselines: Baseline[] = persistentArray<Baseline>("schedule_baselines", () => []);

export function createBaseline(
  projectId: string,
  name: string,
  tasks: Task[],
  extra?: { kind?: Baseline["kind"]; contract_id?: string | null }
) {
  const row: Baseline = {
    id: randomUUID(),
    org_id: tasks[0]?.org_id ?? null,
    project_id: projectId,
    name,
    created_at: new Date().toISOString(),
    kind: extra?.kind ?? "manual",
    contract_id: extra?.contract_id ?? null,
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

/** Restore a named baseline snapshot (e.g. from a `.pmtu` package). */
export function addBaselineSnapshot(input: {
  project_id: string;
  org_id?: string | null;
  name: string;
  created_at?: string;
  kind?: Baseline["kind"];
  tasks: Baseline["tasks"];
}) {
  const row: Baseline = {
    id: randomUUID(),
    org_id: input.org_id ?? null,
    project_id: input.project_id,
    name: input.name,
    created_at: input.created_at ?? new Date().toISOString(),
    kind: input.kind ?? "manual",
    contract_id: null,
    tasks: input.tasks.map((t) => ({
      id: t.id,
      start_date: t.start_date,
      end_date: t.end_date,
    })),
  };
  baselines.push(row);
  return row;
}

export function removeBaselines(ids: string[]) {
  const set = new Set(ids);
  for (let i = baselines.length - 1; i >= 0; i--) {
    if (set.has(baselines[i]!.id)) baselines.splice(i, 1);
  }
}
