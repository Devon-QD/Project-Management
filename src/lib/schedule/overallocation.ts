import { addDaysIso, dayDelta } from "@/lib/schedule/cpm";

export type OverallocTask = {
  id: string;
  start_date: string | null;
  end_date: string | null;
};

export type OverallocResource = {
  id: string;
  name: string;
  type?: string | null;
  max_units?: number | null;
  user_id?: string | null;
};

export type OverallocAssignment = {
  task_id: string;
  resource_id: string;
  units: number;
};

export type OverallocCell = {
  resourceId: string;
  resourceName: string;
  date: string;
  units: number;
  maxUnits: number;
};

export type OverallocResult = {
  cells: OverallocCell[];
  over: OverallocCell[];
};

function daysInclusive(start: string, end: string): string[] {
  const n = Math.max(0, dayDelta(start, end));
  const out: string[] = [];
  for (let i = 0; i <= n; i++) out.push(addDaysIso(start, i));
  return out;
}

/**
 * Sum assignment units per work resource per calendar day the task occupies.
 * Over-allocated when the sum exceeds `max_units` (default 1.0 = 100%).
 * Not levelling — display only.
 */
export function resourceOverallocation(input: {
  tasks: OverallocTask[];
  resources: OverallocResource[];
  assignments: OverallocAssignment[];
}): OverallocResult {
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const resById = new Map(input.resources.map((r) => [r.id, r]));
  const byKey = new Map<string, OverallocCell>();

  for (const a of input.assignments) {
    const res = resById.get(a.resource_id);
    if (!res || (res.type && res.type !== "work")) continue;
    const task = taskById.get(a.task_id);
    if (!task?.start_date) continue;
    const end = task.end_date ?? task.start_date;
    const maxUnits =
      res.max_units != null && res.max_units > 0 ? res.max_units : 1;
    const units = Number.isFinite(a.units) ? a.units : 1;
    for (const date of daysInclusive(task.start_date, end)) {
      const key = `${res.id}:${date}`;
      const row = byKey.get(key);
      if (row) {
        row.units += units;
      } else {
        byKey.set(key, {
          resourceId: res.id,
          resourceName: res.name,
          date,
          units,
          maxUnits,
        });
      }
    }
  }

  const cells = [...byKey.values()].sort(
    (a, b) =>
      a.resourceName.localeCompare(b.resourceName) ||
      a.date.localeCompare(b.date)
  );
  const over = cells.filter((c) => c.units > c.maxUnits + 1e-9);
  return { cells, over };
}

/**
 * Same person on two projects (shared `user_id`) sums units against one max.
 * Resources without a user stay project-scoped — names are not invented as identity.
 * Not levelling — display only.
 */
export function foldOrgResources(resources: OverallocResource[]): {
  resources: OverallocResource[];
  remap: Map<string, string>;
} {
  const remap = new Map<string, string>();
  const folded = new Map<string, OverallocResource>();
  for (const r of resources) {
    const id = r.user_id ? `user:${r.user_id}` : r.id;
    remap.set(r.id, id);
    const maxUnits =
      r.max_units != null && r.max_units > 0 ? r.max_units : 1;
    const prev = folded.get(id);
    if (!prev) {
      folded.set(id, {
        id,
        name: r.name,
        type: r.type ?? "work",
        max_units: maxUnits,
        user_id: r.user_id ?? null,
      });
    } else {
      prev.max_units = Math.max(prev.max_units ?? 1, maxUnits);
    }
  }
  return { resources: [...folded.values()], remap };
}

export function orgResourceOverallocation(input: {
  tasks: OverallocTask[];
  resources: OverallocResource[];
  assignments: OverallocAssignment[];
}): OverallocResult {
  const { resources, remap } = foldOrgResources(input.resources);
  return resourceOverallocation({
    tasks: input.tasks,
    resources,
    assignments: input.assignments.map((a) => ({
      ...a,
      resource_id: remap.get(a.resource_id) ?? a.resource_id,
    })),
  });
}
