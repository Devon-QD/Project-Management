import { describe, expect, it } from "vitest";

import { projectCashFlow } from "@/modules/budget/cash-flow";
import { projectEvm } from "@/modules/budget/evm";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { createBaseline } from "@/modules/schedule/baselines";
import {
  addAssignment,
  addResource,
  seedResourceRates,
  type ScheduleResource,
} from "@/modules/schedule/import/store";
import { createTask, listTasks } from "@/modules/tasks/store";

const ORG = "org-1";

/**
 * Two weeks of a crew at TT$100/h, TT$150/h from the second Monday, on cost
 * code A (5 × 8 × 100 + 5 × 8 × 150 = 10,000), then 50 units of a TT$20
 * material on a task coded B (1,000). A cancelled task carries none.
 * May 2026 has no fixed public holidays on these days.
 */
function seed() {
  const { project } = createProjectFromWizard({
    org_id: ORG,
    name: `Schedule cost ${crypto.randomUUID().slice(0, 6)}`,
    start_date: "2026-05-01",
    end_date: "2026-06-30",
    creator: { id: "u1", name: "Pat" },
  });
  const [a, b] = listCostCodes();
  const res = (over: Partial<ScheduleResource>): ScheduleResource =>
    addResource({
      id: crypto.randomUUID(),
      org_id: ORG,
      project_id: project.id,
      msp_uid: null,
      name: "Resource",
      type: "work",
      user_id: null,
      calendar_id: null,
      ...over,
    });
  const crew = res({ name: "Crew", standard_rate: 100, cost_code_id: a!.id });
  seedResourceRates(crew, [
    { effective_from: null, standard_rate: 100, overtime_rate: null },
    { effective_from: "2026-05-11", standard_rate: 150, overtime_rate: null },
  ]);
  const concrete = res({ name: "Concrete", type: "material", standard_rate: 20 });
  seedResourceRates(concrete);
  const task = (title: string, start: string, end: string, over: Record<string, unknown> = {}) =>
    createTask({ org_id: ORG, project_id: project.id, title, start_date: start, end_date: end, ...over });
  const pour = task("Pour", "2026-05-04", "2026-05-15", { progress: 50 });
  const supply = task("Supply", "2026-05-18", "2026-05-22", { cost_code_id: b!.id });
  const dropped = task("Dropped", "2026-05-04", "2026-05-08", { status: "cancelled" });
  const assign = (taskId: string, resourceId: string, units: number) =>
    addAssignment({ id: crypto.randomUUID(), org_id: ORG, project_id: project.id, task_id: taskId, resource_id: resourceId, units });
  assign(pour.id, crew.id, 1);
  assign(supply.id, concrete.id, 50);
  assign(dropped.id, crew.id, 1);
  return { project, a: a!, b: b!, pour, supply };
}

describe("schedule cost from the stores", () => {
  it("costs resources by rate table, materials by units, codes by resource then task", () => {
    const { project, a, b, pour, supply } = seed();
    const cost = projectScheduleCost(project.id, { today: "2026-05-01" });
    expect(cost.total).toBe(11_000);
    expect(cost.byCostCode).toEqual({ [a.id]: 10_000, [b.id]: 1_000 });
    expect(cost.byTask[pour.id]).toBe(10_000);
    expect(cost.byTask[supply.id]).toBe(1_000);
    expect(cost.uncoded).toBe(0);
  });

  it("puts the scheduled cost on the cash-flow curve, cumulative by month", () => {
    const { project } = seed();
    const curve = projectCashFlow(project.id, "2026-06-30");
    const scheduled = curve.map((p) => p.scheduled);
    expect(scheduled.every((v) => typeof v === "number")).toBe(true);
    expect(Math.max(...(scheduled as number[]))).toBe(11_000);
    expect(curve[curve.length - 1]!.scheduled).toBe(11_000);
  });

  it("earned value follows baseline cost when the baseline carries cost", () => {
    const { project, a } = seed();
    upsertBudgetLine({ org_id: ORG, project_id: project.id, cost_code_id: a.id, original_amount_base: 22_000 });

    // No baseline yet: the duration method.
    expect(projectEvm(project.id, "2026-05-08").method).toBe("duration");

    createBaseline(project.id, "Contract", listTasks(project.id));
    const evm = projectEvm(project.id, "2026-05-08");
    expect(evm.method).toBe("cost_loaded");
    expect(evm.baselineCost).toBe(11_000);
    // Through Friday 8 May: five days at TT$100/h × 8 h.
    expect(evm.plannedCost).toBe(4_000);
    expect(evm.pv).toBeCloseTo(22_000 * (4_000 / 11_000), 6);
    // Pour (10,000 of 11,000) is half done.
    expect(evm.ev).toBeCloseTo(22_000 * (5_000 / 11_000), 6);
  });

  it("a baseline with no cost keeps the duration method", () => {
    const { project } = createProjectFromWizard({
      org_id: ORG,
      name: `No cost ${crypto.randomUUID().slice(0, 6)}`,
      start_date: "2026-05-01",
      end_date: "2026-06-30",
      creator: { id: "u1", name: "Pat" },
    });
    createTask({ org_id: ORG, project_id: project.id, title: "Work", start_date: "2026-05-04", end_date: "2026-05-15" });
    createBaseline(project.id, "Plain", listTasks(project.id));
    const evm = projectEvm(project.id, "2026-05-08");
    expect(evm.method).toBe("duration");
    expect(evm.baselineName).toBe("Plain");
    expect(evm.baselineCost).toBeNull();
  });
});
