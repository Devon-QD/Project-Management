import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  discardScenario,
  ensureDraftScenario,
  overlayForScenario,
  setScenarioDate,
} from "@/modules/schedule/scenario-store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { changeTaskDates, createTask, getTask } from "@/modules/tasks/store";

function unique() {
  return `WIF-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

describe("what-if overlay", () => {
  it("stores overlay dates without moving the task", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "What-if probe",
      code: unique(),
      start_date: "2026-01-06",
      end_date: "2026-12-31",
      creator: { id: "u1", name: "Tester" },
    });
    const task = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Pour slab",
      start_date: "2026-03-02",
      end_date: "2026-03-10",
    });
    const scenario = ensureDraftScenario({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      created_by: "u1",
    });
    setScenarioDate({
      scenario_id: scenario.id,
      task_id: task.id,
      start_date: "2026-03-09T04:00:00.000Z",
      end_date: "2026-03-17T04:00:00.000Z",
    });
    const live = getTask(task.id)!;
    expect(live.start_date).toBe("2026-03-02");
    expect(live.end_date).toBe("2026-03-10");
    const overlay = overlayForScenario(scenario.id);
    expect(overlay[0]?.wouldMove).toBe(true);
    expect(overlay[0]?.start).toBe("2026-03-09");
    discardScenario(scenario.id);
    expect(overlayForScenario(scenario.id)).toEqual([]);
    expect(getTask(task.id)?.start_date).toBe("2026-03-02");
  });

  it("promote path is changeTaskDates, discard leaves zero overlay", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "What-if promote",
      code: unique(),
      start_date: "2026-01-06",
      end_date: "2026-12-31",
      creator: { id: "u1", name: "Tester" },
    });
    const task = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Steel",
      start_date: "2026-04-01",
      end_date: "2026-04-08",
    });
    const scenario = ensureDraftScenario({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      created_by: "u1",
    });
    setScenarioDate({
      scenario_id: scenario.id,
      task_id: task.id,
      start_date: "2026-04-06",
      end_date: "2026-04-13",
    });
    const res = changeTaskDates({
      taskId: task.id,
      start_date: "2026-04-06",
      end_date: "2026-04-13",
      reason: "What-if: delay",
      source: "what-if",
      actor: { id: "u1", name: "Tester" },
      expectedVersion: task.version,
    });
    expect(res.ok).toBe(true);
    discardScenario(scenario.id);
    expect(getTask(task.id)?.start_date).toBe("2026-04-06");
  });
});
