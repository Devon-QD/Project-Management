/**
 * projectCpm keeps each project's CPM state per worker and updates it from
 * what changed. Whatever the sequence of edits, its answer must equal a
 * fresh full calculation of the same tasks.
 */
import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import { forgetProjectCpm, projectCpm } from "@/modules/schedule/project-cpm";
import { createTask, listTasks, type Task } from "@/modules/tasks/store";

type Dep = NonNullable<Task["dependencies"]>[number];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function seed(n: number) {
  const { project } = createProjectFromWizard({
    org_id: "org-cpm",
    name: `CPM ${Math.random().toString(36).slice(2, 8)}`,
    creator: { id: "u-cpm", name: "Pat" },
  });
  const base = { org_id: project.org_id, project_id: project.id };
  for (let i = 0; i < n; i++) {
    const start = addDays("2027-01-04", i * 3);
    createTask({ ...base, title: `T${i}`, start_date: start, end_date: addDays(start, 2 + (i % 5)) });
  }
  const tasks = listTasks(project.id).map((t, i, all) => ({
    ...t,
    dependencies: (i > 0
      ? [{ depends_on_task_id: all[i - 1]!.id, type: "FS", lag_days: i % 7 === 0 ? 2 : 0 }]
      : []) as unknown as Dep[],
  }));
  return { projectId: project.id, tasks };
}

/** One random edit: dates, a constraint, a deadline, or a link added or removed. */
function edit(rnd: () => number, tasks: Task[]): Task[] {
  const next = [...tasks];
  const i = Math.floor(rnd() * next.length);
  const t = { ...next[i]! };
  const r = rnd();
  if (r < 0.4 && t.start_date) {
    const shift = Math.floor(rnd() * 9) - 4;
    t.start_date = addDays(t.start_date, shift);
    t.end_date = addDays(t.end_date ?? t.start_date, shift + Math.floor(rnd() * 3));
  } else if (r < 0.55) {
    t.constraint_type = rnd() < 0.5 ? "SNET" : "FNLT";
    t.constraint_date = addDays("2027-01-04", Math.floor(rnd() * 120));
  } else if (r < 0.65) {
    t.deadline = rnd() < 0.3 ? null : addDays("2027-01-04", Math.floor(rnd() * 150));
  } else {
    const deps = [...((t.dependencies ?? []) as Dep[])];
    if (deps.length && rnd() < 0.5) deps.splice(Math.floor(rnd() * deps.length), 1);
    else if (i > 1) {
      const j = Math.floor(rnd() * i);
      deps.push({ depends_on_task_id: next[j]!.id, type: rnd() < 0.7 ? "FS" : "SS", lag_days: Math.floor(rnd() * 4) } as unknown as Dep);
    }
    t.dependencies = deps as Task["dependencies"];
  }
  next[i] = t;
  return next;
}

describe("projectCpm with kept state", () => {
  it("answers as a fresh full calculation after every edit", () => {
    const { projectId, tasks: first } = seed(40);
    const rnd = rng(17);
    let tasks = first;
    forgetProjectCpm();
    for (let step = 0; step < 120; step++) {
      tasks = edit(rnd, tasks);
      const kept = projectCpm(projectId, tasks, {});
      forgetProjectCpm(projectId);
      const fresh = projectCpm(projectId, tasks, {});
      expect(kept).toEqual(fresh);
    }
  });

  it("gives one result per task, in task order, with the linked chain critical", () => {
    const { projectId, tasks } = seed(25);
    forgetProjectCpm();
    const got = projectCpm(projectId, tasks, {});
    expect(got.map((r) => r.id)).toEqual(tasks.map((t) => t.id));
    expect(got.filter((r) => r.critical).length).toBeGreaterThan(1);
  });

  it("returns a fresh array each time and keeps a bounded number of projects", () => {
    const { projectId, tasks } = seed(5);
    const a = projectCpm(projectId, tasks, {});
    const b = projectCpm(projectId, tasks, {});
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
    a.sort((x, y) => y.id.localeCompare(x.id));
    expect(projectCpm(projectId, tasks, {})).toEqual(b);
    for (let i = 0; i < 20; i++) {
      const p = seed(3);
      projectCpm(p.projectId, p.tasks, {});
    }
    const g = globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>;
    expect(g[Symbol.for("pm-tu.project-cpm.states")]!.size).toBeLessThanOrEqual(16);
  });
});
