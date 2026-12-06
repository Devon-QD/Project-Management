/**
 * The bulk import writers (1.27.0) store links the way setTaskDependencies
 * does, so hour lags (1.25) keep their unit and hours.
 */
import { describe, expect, it } from "vitest";

import {
  createTasksBulk,
  listTaskDependencies,
  updateTasksBulk,
} from "@/modules/tasks/store";

const PROJECT = `p-bulk-links-${crypto.randomUUID()}`;

describe("bulk task writes keep hour lags", () => {
  it("createTasksBulk and updateTasksBulk store lag_unit and lag_hours", () => {
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const c = crypto.randomUUID();
    createTasksBulk([
      { id: a, org_id: "org-1", project_id: PROJECT, title: "Pour slab", wbs_code: "1" },
      {
        id: b,
        org_id: "org-1",
        project_id: PROJECT,
        title: "Strip forms",
        wbs_code: "2",
        dependencies: [{ depends_on_task_id: a, type: "FS", lag_days: 1, lag_unit: "h", lag_hours: 4 }],
      },
      {
        id: c,
        org_id: "org-1",
        project_id: PROJECT,
        title: "Clean up",
        wbs_code: "3",
        dependencies: [{ depends_on_task_id: b, type: "FS", lag_days: 2 }],
      },
    ]);
    expect(listTaskDependencies(b)[0]).toMatchObject({ lag_days: 1, lag_unit: "h", lag_hours: 4 });
    expect(listTaskDependencies(c)[0]).toMatchObject({ lag_days: 2, lag_unit: null, lag_hours: null });

    updateTasksBulk([
      {
        id: c,
        patch: {
          dependencies: [{ depends_on_task_id: b, type: "SS", lag_days: 0, lag_unit: "h", lag_hours: 1.5 }],
        },
      },
    ]);
    expect(listTaskDependencies(c)[0]).toMatchObject({ type: "SS", lag_unit: "h", lag_hours: 1.5 });
  });
});
