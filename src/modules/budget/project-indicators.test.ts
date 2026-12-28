import { describe, expect, it } from "vitest";

import { projectKpis } from "@/lib/dashboard/kpis";
import { addCostEntry } from "@/modules/budget/cost-entries";
import { projectEvm } from "@/modules/budget/evm";
import { listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { baselineDatesFor, createBaseline } from "@/modules/schedule/baselines";
import { createTask, listTasks } from "@/modules/tasks/store";

const ORG = "org-1";

function project() {
  return createProjectFromWizard({
    org_id: ORG,
    name: `Indicators ${crypto.randomUUID().slice(0, 6)}`,
    start_date: "2026-05-01",
    end_date: "2026-06-30",
    creator: { id: "u1", name: "Pat" },
  }).project;
}

describe("health SPI", () => {
  it("is measured against the baseline: moving late work later does not hide it", () => {
    const p = project();
    const t = createTask({ org_id: ORG, project_id: p.id, title: "Work", start_date: "2026-05-01", end_date: "2026-05-10" });
    expect(baselineDatesFor(listTasks(p.id))).toBeNull();
    createBaseline(p.id, "Contract", listTasks(p.id));

    const moved = listTasks(p.id).map((x) => (x.id === t.id ? { ...x, start_date: "2026-06-01", end_date: "2026-06-10" } : x));
    // Against the current dates nothing is due yet; against the plan it all is.
    expect(projectKpis(moved, null, "2026-05-08").healthReasons.join()).toContain("SPI 1.00");
    const kpis = projectKpis(moved, baselineDatesFor(moved), "2026-05-08");
    expect(kpis.health).toBe("red");
    expect(kpis.healthReasons.join()).toContain("SPI 0.00");
  });

  it("takes each project's own baseline for tasks of several projects", () => {
    const [a, b] = [project(), project()];
    for (const p of [a, b]) createTask({ org_id: ORG, project_id: p.id, title: "Work", start_date: "2026-05-01", end_date: "2026-05-10" });
    const all = [...listTasks(a.id), ...listTasks(b.id)];
    createBaseline(a.id, "A", listTasks(a.id));
    expect(baselineDatesFor(all)!.size).toBe(1);
    createBaseline(b.id, "B", listTasks(b.id));
    expect([...baselineDatesFor(all)!.keys()].sort()).toEqual(all.map((t) => t.id).sort());
  });
});

describe("project indicators", () => {
  it("a late finish: SPI returns to 1.00, SPI(t) does not", () => {
    const p = project();
    createTask({
      org_id: ORG,
      project_id: p.id,
      title: "Work",
      start_date: "2026-05-01",
      end_date: "2026-05-10",
    });
    createBaseline(p.id, "Contract", listTasks(p.id));
    const [code] = listCostCodes();
    upsertBudgetLine({ org_id: ORG, project_id: p.id, cost_code_id: code!.id, original_amount_base: 10_000 });
    addCostEntry({ org_id: ORG, project_id: p.id, cost_code_id: code!.id, amount_base: 4_000, description: "Crew", entry_date: "2026-05-05", po_id: null });

    const task = listTasks(p.id)[0]!;
    task.progress = 20;
    const mid = projectEvm(p.id, "2026-05-05");
    expect(mid.spi).toBeCloseTo(0.4);
    expect(mid.earned).toMatchObject({ at: 5, plannedDays: 10 });
    expect(mid.earned!.es).toBeCloseTo(2);
    // 8,000 of work left for 6,000.
    expect(mid.tcpi).toBeCloseTo(8_000 / 6_000);

    Object.assign(task, { progress: 100, status: "done", end_date: "2026-05-20", actual_finish: "2026-05-20" });
    const end = projectEvm(p.id, "2026-06-30");
    expect(end.spi).toBeCloseTo(1);
    expect(end.earned).toMatchObject({ es: 10, at: 20, spiT: 0.5 });
    expect(end.tcpi).toBeNull();
  });
});
