import { describe, expect, it } from "vitest";

import {
  groupBySwimlane,
  horizonBucket,
  projectRoadmapItems,
  taskRoadmapItems,
} from "@/modules/roadmap/items";
import type { Project, ProjectMember } from "@/modules/projects/store";
import type { Task } from "@/modules/tasks/store";

function project(partial: Partial<Project> & Pick<Project, "id" | "name">): Project {
  return {
    org_id: "org",
    code: partial.code ?? "PRJ",
    description: "",
    status: "active",
    client_company_id: null,
    template_id: null,
    start_date: "2026-01-01",
    end_date: "2026-06-30",
    health: "green",
    custom_fields: {},
    created_by: "u1",
    version: 1,
    deleted_at: null,
    roadmap_horizon: null,
    target_quarter: null,
    ...partial,
  };
}

function task(
  partial: Partial<Task> & Pick<Task, "id" | "title" | "project_id">
): Task {
  return {
    org_id: "org",
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: "2026-01-01",
    end_date: "2026-01-15",
    progress: 0,
    parent_id: null,
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "2026-01-01T00:00:00Z",
    roadmap_horizon: null,
    target_quarter: null,
    milestone: false,
    ...partial,
  };
}

describe("roadmap items", () => {
  it("builds project cards from SoT projects", () => {
    const p = project({
      id: "p1",
      name: "Tower",
      code: "TWR",
      roadmap_horizon: "now",
      target_quarter: "2026-Q1",
    });
    const items = projectRoadmapItems(
      [p],
      new Map([["p1", []]]),
      new Map([
        [
          "p1",
          [
            {
              id: "m1",
              project_id: "p1",
              user_id: "u1",
              user_name: "Alex PM",
              project_role: "pm",
            } satisfies ProjectMember,
          ],
        ],
      ])
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("Tower");
    expect(items[0]!.roadmap_horizon).toBe("now");
    expect(items[0]!.owner_name).toBe("Alex PM");
    expect(items[0]!.kind).toBe("project");
  });

  it("includes milestones and placed tasks only", () => {
    const p = project({ id: "p1", name: "Tower" });
    const tasks = [
      task({ id: "t1", project_id: "p1", title: "Mobilise", milestone: true }),
      task({
        id: "t2",
        project_id: "p1",
        title: "Fit-out",
        roadmap_horizon: "next",
      }),
      task({ id: "t3", project_id: "p1", title: "Ordinary" }),
    ];
    const items = taskRoadmapItems(p, tasks);
    expect(items.map((i) => i.title).sort()).toEqual(["Fit-out", "Mobilise"]);
  });

  it("groups swimlanes and buckets horizons", () => {
    expect(horizonBucket(null)).toBe("backlog");
    expect(horizonBucket("now")).toBe("now");
    const items = projectRoadmapItems(
      [
        project({ id: "p1", name: "A", code: "A" }),
        project({ id: "p2", name: "B", code: "B" }),
      ],
      new Map(),
      new Map()
    );
    const lanes = groupBySwimlane(items, "project", {
      project: new Map([
        ["p1", "A"],
        ["p2", "B"],
      ]),
      team: new Map(),
    });
    expect(lanes).toHaveLength(2);
  });
});
