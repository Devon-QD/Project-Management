import { describe, expect, it } from "vitest";

import {
  isProjectWorkViewPath,
  matchProjectView,
  projectViewHref,
} from "@/modules/tasks/project-views";

const id = "p1";
const root = `/projects/${id}`;

describe("matchProjectView", () => {
  it("matches table exactly without stealing nested task views", () => {
    expect(matchProjectView(`${root}/tasks`)).toEqual({
      id: "table",
      label: "Table",
    });
    expect(matchProjectView(`${root}/tasks/board`)).toEqual({
      id: "board",
      label: "Board",
    });
    expect(matchProjectView(`${root}/tasks/dependencies`)).toEqual({
      id: "dependencies",
      label: "Dependencies",
    });
    expect(matchProjectView(`${root}/tasks/workload`)).toEqual({
      id: "workload",
      label: "Workload",
    });
  });

  it("matches gantt, forecast, and roadmap aliases", () => {
    expect(matchProjectView(`${root}/schedule`)).toEqual({
      id: "gantt",
      label: "Gantt",
    });
    expect(matchProjectView(`${root}/insights`)).toEqual({
      id: "forecast",
      label: "Forecast",
    });
    expect(matchProjectView(`${root}/tasks/forecast`)).toEqual({
      id: "forecast",
      label: "Forecast",
    });
    expect(matchProjectView(`${root}/roadmap`)).toEqual({
      id: "roadmap",
      label: "Roadmap",
    });
  });

  it("ignores pop-out gantt and non-work paths", () => {
    expect(matchProjectView(`${root}/schedule/gantt`)).toBeNull();
    expect(matchProjectView(root)).toBeNull();
    expect(matchProjectView(`${root}/budget`)).toBeNull();
    expect(isProjectWorkViewPath(`${root}/tasks`)).toBe(true);
    expect(isProjectWorkViewPath(`${root}/budget`)).toBe(false);
  });
});

describe("projectViewHref", () => {
  it("preserves shared filter params including ?task=", () => {
    const params = new URLSearchParams(
      "task=t1&due=overdue&sort=wbs&noise=1"
    );
    expect(projectViewHref(id, "tasks/board", params)).toBe(
      `/projects/${id}/tasks/board?task=t1&due=overdue&sort=wbs`
    );
  });

  it("omits empty query", () => {
    expect(projectViewHref(id, "schedule")).toBe(`/projects/${id}/schedule`);
  });
});
