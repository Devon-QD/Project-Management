import { describe, expect, it } from "vitest";

import {
  computeInterfaceOverlay,
  computeMasterCpm,
  cyclePathMessage,
  interfaceWouldCycle,
  withInterfaceDeps,
} from "@/modules/schedule/interface-links";
import type { Task } from "@/modules/tasks/store";

function task(
  id: string,
  project_id: string,
  p: Partial<Task> = {}
): Task {
  return {
    id,
    org_id: "org-1",
    project_id,
    title: id,
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: "2026-03-01",
    end_date: "2026-03-05",
    progress: 0,
    parent_id: null,
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "",
    ...p,
  };
}

describe("interface links overlay + cycles", () => {
  it("FS+2d from A commencement delays B site-setup overlay, not stored dates", () => {
    const commencement = task("commencement", "proj-a", {
      title: "Commencement",
      start_date: "2026-03-01",
      end_date: "2026-03-10",
    });
    const site = task("site-setup", "proj-b", {
      title: "Site setup",
      start_date: "2026-03-08",
      end_date: "2026-03-12",
    });
    const stored = {
      start: site.start_date,
      end: site.end_date,
    };
    const links = [
      {
        pred_task_id: commencement.id,
        succ_task_id: site.id,
        type: "FS" as const,
        lag_days: 2,
      },
    ];
    const overlay = computeInterfaceOverlay([commencement, site], links);
    const b = overlay.find((o) => o.id === site.id);
    expect(b?.wouldMove).toBe(true);
    // FS: succ starts the day after pred finish + lag → 11 Mar + 2d = 13 Mar
    expect(b?.start).toBe("2026-03-13");
    expect(site.start_date).toBe(stored.start);
    expect(site.end_date).toBe(stored.end);
  });

  it("refuses A→B→A with task names, not a throw", () => {
    const a = task("a", "proj-a", { title: "Commencement" });
    const b = task("b", "proj-b", { title: "Site setup" });
    const existing = [
      {
        pred_task_id: a.id,
        succ_task_id: b.id,
        type: "FS" as const,
        lag_days: 0,
      },
    ];
    expect(interfaceWouldCycle([a, b], existing, a.id, b.id)).toBe(true);
    const message = cyclePathMessage(
      [a, b],
      existing,
      a.id,
      b.id,
      (id) => (id === a.id ? "CHAG-01" : "PRJ-007")
    );
    expect(message).toMatch(/Circular interface/);
    expect(message).toMatch(/Commencement/);
    expect(message).toMatch(/Site setup/);
    expect(message).toMatch(/CHAG-01/);
    expect(message).toMatch(/PRJ-007/);
  });

  it("keeps SS/FF/SF as typed extra predecessors", () => {
    const a = task("a", "proj-a", {
      start_date: "2026-04-01",
      end_date: "2026-04-10",
    });
    const b = task("b", "proj-b", {
      start_date: "2026-04-01",
      end_date: "2026-04-04",
    });
    for (const type of ["SS", "FF", "SF"] as const) {
      const grafted = withInterfaceDeps(
        [a, b],
        [{ pred_task_id: a.id, succ_task_id: b.id, type, lag_days: 3 }]
      );
      const dep = grafted.find((t) => t.id === b.id)!.dependencies[0]!;
      expect(dep.type).toBe(type);
      expect(dep.lag_days).toBe(3);
    }
  });

  it("master CPM concatenates networks so an interface can make B critical", () => {
    const a = task("a", "proj-a", {
      start_date: "2026-05-01",
      end_date: "2026-05-11",
    });
    const b = task("b", "proj-b", {
      start_date: "2026-05-01",
      end_date: "2026-05-02",
      // Automatic, so the link places it (a manual task stays on its own date).
      schedule_mode: "auto",
    });
    const cpm = computeMasterCpm(
      [a, b],
      [
        {
          pred_task_id: a.id,
          succ_task_id: b.id,
          type: "FS",
          lag_days: 0,
        },
      ]
    );
    expect(cpm.find((r) => r.id === a.id)?.critical).toBe(true);
    expect(cpm.find((r) => r.id === b.id)?.critical).toBe(true);
  });
});
