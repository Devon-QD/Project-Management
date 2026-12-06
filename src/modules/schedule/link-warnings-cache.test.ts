/**
 * projectLinkWarnings keeps its answer per worker while the exact engine
 * input is unchanged. Any change to a task's dates, links or mode must give
 * the new answer, never the kept one.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { linkWarnings } from "@/lib/schedule/auto-schedule";
import { forgetProjectCalcs } from "@/lib/schedule/calc-cache";
import { createProjectFromWizard } from "@/modules/projects/store";
import { autoInputFor, projectLinkWarnings } from "@/modules/schedule/auto-reschedule";
import { createTask, listTasks, type Task } from "@/modules/tasks/store";

type Dep = NonNullable<Task["dependencies"]>[number];

function seed() {
  const { project } = createProjectFromWizard({
    org_id: "org-lw",
    name: `Links ${Math.random().toString(36).slice(2, 8)}`,
    creator: { id: "u-lw", name: "Pat" },
  });
  const base = { org_id: project.org_id, project_id: project.id, schedule_mode: "manual" as const };
  createTask({ ...base, title: "Pour slab L2", start_date: "2027-03-01", end_date: "2027-03-05" });
  createTask({ ...base, title: "Strip forms", start_date: "2027-03-08", end_date: "2027-03-09" });
  const [a, b] = listTasks(project.id);
  const link = [{ depends_on_task_id: a!.id, type: "FS", lag_days: 0 }] as unknown as Dep[];
  return { projectId: project.id, a: a!, b: { ...b!, dependencies: link } };
}

const fresh = (projectId: string, tasks: Task[]) => {
  const input = autoInputFor(projectId, tasks);
  return linkWarnings({ tasks: input.tasks, projectStart: input.projectStart, statusDate: input.statusDate });
};

describe("projectLinkWarnings kept per worker", () => {
  it("follows every edit and is never served stale", () => {
    forgetProjectCalcs();
    const { projectId, a, b } = seed();
    const steps: Task[][] = [
      [a, b], // respects the link
      [a, { ...b, start_date: "2027-03-03", end_date: "2027-03-04" }], // starts before A finishes
      [a, { ...b, start_date: "2027-03-03", end_date: "2027-03-04" }], // same input: kept answer
      [{ ...a, end_date: "2027-03-02" }, { ...b, start_date: "2027-03-03", end_date: "2027-03-04" }], // A shorter: fine again
      [a, { ...b, start_date: "2027-03-03", end_date: "2027-03-04", dependencies: [] }], // link removed
      [a, { ...b, start_date: "2027-03-03", end_date: "2027-03-04" }], // link back: broken again
    ];
    const seen: string[][] = [];
    for (const tasks of steps) {
      const got = projectLinkWarnings(projectId, tasks);
      expect(got).toEqual(fresh(projectId, tasks));
      seen.push(Object.keys(got));
    }
    expect(seen).toEqual([[], [b.id], [b.id], [], [], [b.id]]);
  });
});
