import { describe, expect, it } from "vitest";

import { SPEC_BY_KEY } from "@/lib/persistence/schema";
import { tableDdl } from "@/lib/persistence/sync";

describe("hot-path indexes", () => {
  it("covers task parent/live filters and dependency reverse lookups", () => {
    const ddl = tableDdl(SPEC_BY_KEY.get("tasks")!).join("\n");
    expect(ddl).toContain("tasks_parent_id_idx");
    expect(ddl).toContain("tasks_org_id_idx");
    expect(ddl).toContain("task_dependencies_depends_on_task_id_idx");
  });

  it("indexes notification inbox by user", () => {
    const ddl = tableDdl(SPEC_BY_KEY.get("notifications")!).join("\n");
    expect(ddl).toContain("notifications_user_id_idx");
  });

  it("puts tenant org_id on schedule collections that were project-only", () => {
    for (const key of [
      "project_members",
      "schedule_baselines",
      "schedule_calendars",
      "schedule_resources",
      "schedule_assignments",
      "master_schedule_members",
      "master_interface_links",
      "schedule_scenario_dates",
    ] as const) {
      const spec = SPEC_BY_KEY.get(key)!;
      expect(spec.columns.org_id).toBe("text");
      expect(tableDdl(spec).join("\n")).toContain(`${spec.table}_org_id_idx`);
    }
  });
});
