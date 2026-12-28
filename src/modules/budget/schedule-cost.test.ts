import { describe, expect, it } from "vitest";

import { projectCashFlow } from "@/modules/budget/cash-flow";
import { projectEvm } from "@/modules/budget/evm";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { computeBuiltinFieldValues } from "@/modules/custom-fields/compute";
import { baselineFigures } from "@/modules/schedule/baseline-figures";
import { baselineInSlot, createBaseline, latestBaselineOf, listBaselines } from "@/modules/schedule/baselines";
import {
  addAssignment,
  addResource,
  seedResourceRates,
  setResourceRates,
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
  return { project, a: a!, b: b!, pour, supply, crew };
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
    // Earned 5,000 of cost: five days at 800, then 1,000 of Monday 11 May's 1,200.
    expect(evm.earned!.at).toBe(5);
    expect(evm.earned!.es).toBeCloseTo(7 + 1_000 / 1_200, 6);
    // Over the weekend it is still ahead, and never late for days with no work.
    expect(projectEvm(project.id, "2026-05-10").earned!.svT).toBeCloseTo(1_000 / 1_200, 6);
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

  it("a baseline keeps its cost as planned: a rate rise later doesn't move earned value (1.38)", () => {
    const { project, a, pour, supply, crew } = seed();
    upsertBudgetLine({ org_id: ORG, project_id: project.id, cost_code_id: a.id, original_amount_base: 22_000 });
    const tasks = listTasks(project.id);
    createBaseline(project.id, "Kept", tasks, { figures: baselineFigures(project.id, tasks, { today: "2026-05-01" }) });
    const kept = latestBaselineOf(project.id)!;
    expect(kept.costs?.total).toBe(11_000);
    // Duration as the Duration column shows it (working days on the project calendar).
    const dur = computeBuiltinFieldValues(project.id, tasks, ["@duration"]);
    const durationOf = (id: string) => dur.values["@duration"]?.[dur.ids.indexOf(id)];
    expect(kept.tasks.find((t) => t.id === pour.id)).toMatchObject({ duration: durationOf(pour.id), cost: 10_000 });
    expect(kept.tasks.find((t) => t.id === supply.id)).toMatchObject({ duration: durationOf(supply.id), cost: 1_000 });
    expect(durationOf(pour.id)).toBeGreaterThanOrEqual(10);

    // The crew now costs TT$300/h throughout: the schedule costs more, the baseline doesn't.
    setResourceRates(crew, [{ effective_from: null, standard_rate: 300, overtime_rate: null }], "2026-05-01");
    expect(projectScheduleCost(project.id, { today: "2026-05-01" }).total).toBe(25_000);
    const evm = projectEvm(project.id, "2026-05-08");
    expect(evm.method).toBe("cost_loaded");
    expect(evm.baselineCost).toBe(11_000);
    expect(evm.plannedCost).toBe(4_000);

    // Baseline Cost and Cost Variance as fields (Gantt columns, formulas).
    const live = listTasks(project.id);
    const f = computeBuiltinFieldValues(project.id, live, ["@baseline_cost", "@cost_variance", "@baseline_duration", "@cost"], {
      today: "2026-05-01",
    });
    const at = (key: string, id: string) => f.values[key]?.[f.ids.indexOf(id)];
    expect(at("@baseline_cost", pour.id)).toBe(10_000);
    expect(at("@cost", pour.id)).toBe(24_000);
    expect(at("@cost_variance", pour.id)).toBe(14_000);
    expect(at("@baseline_duration", pour.id)).toBe(durationOf(pour.id));
  });

  it("numbers baselines as Project does: a number moves to the newest, made in order", () => {
    const { project } = seed();
    const tasks = listTasks(project.id);
    const first = createBaseline(project.id, "First", tasks, { slot: 1 });
    const second = createBaseline(project.id, "Second", tasks, { slot: 1 });
    const third = createBaseline(project.id, "Third", tasks, { slot: 0 });
    expect(baselineInSlot(project.id, 1)?.id).toBe(second.id);
    expect(listBaselines(project.id).find((b) => b.id === first.id)?.slot).toBeNull();
    expect(baselineInSlot(project.id, 0)?.id).toBe(third.id);
    // Made in one go, still in order: the newest is the last made.
    expect(first.created_at < second.created_at && second.created_at < third.created_at).toBe(true);
    expect(latestBaselineOf(project.id)?.id).toBe(third.id);
    // Dates only: no figures were asked for.
    expect(third.costs).toBeNull();
    expect(third.tasks[0]).not.toHaveProperty("cost");
  });
});
