import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { PROCUREMENT_PHASES } from "@/modules/procurement/packages/phases";
import { persistGlobal } from "@/lib/persistence/state";
import {
  DEMO_PACKAGE_TITLE,
  completePhaseSteps,
  uncompletePhaseSteps,
  createPackage,
  deletePackage,
  deletePackagesForProject,
  ensurePackageDemoSeed,
  getPackage,
  listPackages,
  phaseProgress,
  setActionableStepsStatus,
  updatePhaseSteps,
  updateStepStatus,
} from "@/modules/procurement/packages/store";
import { packageKpis } from "@/modules/procurement/packages/progress";
import { createProjectFromWizard } from "@/modules/projects/store";

describe("CHAG-01 TURHCL A–H package seed", () => {
  it("seeds one ITT package on DEMO_PROJECT_ID with all phases A–H", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();

    const pkgs = listPackages(DEMO_PROJECT_ID);
    expect(pkgs).toHaveLength(1);

    const pkg = pkgs[0]!;
    expect(pkg.title).toBe(DEMO_PACKAGE_TITLE);
    expect(pkg.project_id).toBe(DEMO_PROJECT_ID);
    expect(pkg.method).toBe("ITT");
    expect(pkg.status).toBe("active");
    expect(pkg.task_id).toBe("00000000-0000-4000-8000-000000000522");
    expect(pkg.cost_code_id).toBe("00000000-0000-4000-8000-000000000603");

    const phaseIds = [...new Set(pkg.steps.map((s) => s.phase_id))].sort();
    expect(phaseIds).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);

    const expectedStepCount = PROCUREMENT_PHASES.reduce(
      (n, p) => n + p.steps.length,
      0
    );
    expect(pkg.steps).toHaveLength(expectedStepCount);

    const a = phaseProgress(pkg, "A");
    expect(a.status).toBe("in_progress");
    expect(a.done).toBe(4);

    expect(phaseProgress(pkg, "B").status).toBe("not_started");
  });

  it("is idempotent", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    ensurePackageDemoSeed();
    expect(listPackages(DEMO_PROJECT_ID)).toHaveLength(1);
  });
});

describe("updateStepStatus feeds phase progress", () => {
  it("reflects a saved status in the very next read", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const before = phaseProgress(pkg, "B");

    expect(updateStepStatus({ package_id: pkg.id, step_key: "b_draft", status: "done" })).not.toBeNull();
    const after = phaseProgress(getPackage(pkg.id)!, "B");
    expect(after.done).toBe(before.done + 1);
    expect(after.pct).toBeGreaterThan(before.pct);

    expect(updateStepStatus({ package_id: pkg.id, step_key: "nope", status: "done" })).toBeNull();
    updateStepStatus({ package_id: pkg.id, step_key: "b_draft", status: "not_started" });
  });

  it("kicks persistence so Done write-throughs instead of staying RAM-only", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const g = persistGlobal();
    const calls: number[] = [];
    const prev = g.kick;
    g.kick = () => {
      calls.push(1);
    };
    try {
      expect(
        updateStepStatus({
          package_id: pkg.id,
          step_key: "b_draft",
          status: "done",
        })
      ).not.toBeNull();
      expect(calls.length).toBeGreaterThan(0);
      expect(getPackage(pkg.id)?.steps.find((s) => s.key === "b_draft")?.status).toBe(
        "done"
      );
    } finally {
      g.kick = prev;
      updateStepStatus({
        package_id: pkg.id,
        step_key: "b_draft",
        status: "not_started",
      });
    }
  });

  it("updatePhaseSteps saves every listed step in one persist", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const g = persistGlobal();
    let kicks = 0;
    const prev = g.kick;
    g.kick = () => {
      kicks += 1;
    };
    try {
      expect(
        updatePhaseSteps({
          package_id: pkg.id,
          steps: [
            { key: "b_draft", status: "done" },
            { key: "b_legal_tech", status: "done" },
            { key: "missing", status: "done" },
          ],
        })
      ).not.toBeNull();
      expect(kicks).toBe(1);
      const after = getPackage(pkg.id)!;
      expect(after.steps.find((s) => s.key === "b_draft")?.status).toBe("done");
      expect(after.steps.find((s) => s.key === "b_legal_tech")?.status).toBe(
        "done"
      );
    } finally {
      g.kick = prev;
      updatePhaseSteps({
        package_id: pkg.id,
        steps: [
          { key: "b_draft", status: "not_started" },
          { key: "b_legal_tech", status: "not_started" },
        ],
      });
    }
  });

  it("completePhaseSteps marks every actionable step in that phase Done", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const g = persistGlobal();
    let kicks = 0;
    const prev = g.kick;
    g.kick = () => {
      kicks += 1;
    };
    try {
      updateStepStatus({
        package_id: pkg.id,
        step_key: "c_addenda",
        status: "na",
      });
      const res = completePhaseSteps({ package_id: pkg.id, phase_id: "C" });
      expect(res).not.toBeNull();
      expect(kicks).toBeGreaterThan(0);
      expect(res!.statuses).toEqual({
        c_issue: "done",
        c_tender: "done",
        c_addenda: "na",
      });
      const after = getPackage(pkg.id)!;
      expect(after.steps.find((s) => s.key === "c_issue")?.status).toBe("done");
      expect(after.steps.find((s) => s.key === "c_tender")?.status).toBe("done");
      expect(after.steps.find((s) => s.key === "c_addenda")?.status).toBe("na");
      expect(after.steps.find((s) => s.key === "b_draft")?.status).toBe(
        "not_started"
      );
    } finally {
      g.kick = prev;
      updatePhaseSteps({
        package_id: pkg.id,
        steps: [
          { key: "c_issue", status: "not_started" },
          { key: "c_tender", status: "not_started" },
          { key: "c_addenda", status: "not_started" },
        ],
      });
    }
  });

  it("uncompletePhaseSteps resets Done steps to Not started and leaves N/A", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    try {
      updateStepStatus({
        package_id: pkg.id,
        step_key: "c_addenda",
        status: "na",
      });
      completePhaseSteps({ package_id: pkg.id, phase_id: "C" });
      const res = uncompletePhaseSteps({ package_id: pkg.id, phase_id: "C" });
      expect(res).not.toBeNull();
      expect(res!.reopenedKeys.sort()).toEqual(["c_issue", "c_tender"]);
      expect(res!.statuses).toEqual({
        c_issue: "not_started",
        c_tender: "not_started",
        c_addenda: "na",
      });
      const after = getPackage(pkg.id)!;
      expect(after.steps.find((s) => s.key === "c_issue")?.status).toBe(
        "not_started"
      );
      expect(after.steps.find((s) => s.key === "c_addenda")?.status).toBe("na");
      expect(uncompletePhaseSteps({ package_id: pkg.id, phase_id: "C" })).toBeNull();
    } finally {
      updatePhaseSteps({
        package_id: pkg.id,
        steps: [
          { key: "c_issue", status: "not_started" },
          { key: "c_tender", status: "not_started" },
          { key: "c_addenda", status: "not_started" },
        ],
      });
    }
  });

  it("persists start and finish dates on a step", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const before = pkg.steps.find((s) => s.key === "c_tender")!;
    const g = persistGlobal();
    let kicks = 0;
    const prev = g.kick;
    g.kick = () => {
      kicks += 1;
    };
    try {
      expect(
        updateStepStatus({
          package_id: pkg.id,
          step_key: "c_tender",
          status: before.status,
          planned_start: "2026-03-02",
          planned_end: "2026-03-16",
        })
      ).not.toBeNull();
      expect(kicks).toBeGreaterThan(0);
      const after = getPackage(pkg.id)!.steps.find((s) => s.key === "c_tender")!;
      expect(after.planned_start).toBe("2026-03-02");
      expect(after.planned_end).toBe("2026-03-16");
      expect(
        updateStepStatus({
          package_id: pkg.id,
          step_key: "c_tender",
          status: before.status,
          planned_start: "2026-03-16",
          planned_end: "2026-03-02",
        })
      ).toBeNull();
      expect(
        getPackage(pkg.id)!.steps.find((s) => s.key === "c_tender")?.planned_start
      ).toBe("2026-03-02");
    } finally {
      g.kick = prev;
      updateStepStatus({
        package_id: pkg.id,
        step_key: "c_tender",
        status: before.status,
        planned_start: before.planned_start,
        planned_end: before.planned_end,
      });
    }
  });

  it("soft-delete hides a package from list and get and kicks persist", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Package delete probe",
      code: `PKGDEL-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    const created = createPackage({
      project_id: project.id,
      title: "Stale QA package",
    });
    expect(listPackages(project.id).map((p) => p.id)).toEqual([created.id]);
    const g = persistGlobal();
    let kicks = 0;
    const prev = g.kick;
    g.kick = () => {
      kicks += 1;
    };
    try {
      expect(deletePackage(created.id)).not.toBeNull();
      expect(kicks).toBeGreaterThan(0);
      expect(listPackages(project.id)).toHaveLength(0);
      expect(getPackage(created.id)).toBeNull();
      expect(deletePackage(created.id)).toBeNull();
    } finally {
      g.kick = prev;
    }
  });

  it("deletePackagesForProject hides every live package on that project", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Cascade package delete",
      code: `PKGCAS-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    createPackage({ project_id: project.id, title: "One" });
    createPackage({ project_id: project.id, title: "Two" });
    expect(listPackages(project.id)).toHaveLength(2);
    expect(deletePackagesForProject(project.id)).toHaveLength(2);
    expect(listPackages(project.id)).toHaveLength(0);
    expect(deletePackagesForProject(project.id)).toHaveLength(0);
  });

  it("chains default calendar-day durations from one start date", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Package start chain",
      code: `CHN-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    const created = createPackage({
      project_id: project.id,
      title: "Chained package",
      start_date: "2026-03-06",
    });
    const prf = created.steps.find((s) => s.key === "a_prf")!;
    const funds = created.steps.find((s) => s.key === "a_funds")!;
    const method = created.steps.find((s) => s.key === "a_method")!;
    expect(prf.planned_start).toBe("2026-03-06");
    expect(prf.planned_end).toBe("2026-03-08");
    expect(funds.planned_start).toBe("2026-03-09");
    expect(method.planned_start).toBe(method.planned_end);
  });

  it("overlays custom per-step dates on the chain", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Package custom dates",
      code: `CST-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    const created = createPackage({
      project_id: project.id,
      title: "Custom dates package",
      start_date: "2026-03-02",
      step_dates: [
        {
          key: "a_prf",
          planned_start: "2026-03-10",
          planned_end: "2026-03-12",
        },
      ],
    });
    expect(created.steps.find((s) => s.key === "a_prf")).toMatchObject({
      planned_start: "2026-03-10",
      planned_end: "2026-03-12",
    });
    expect(created.steps.find((s) => s.key === "a_funds")?.planned_start).toBe(
      "2026-03-05"
    );
  });

  it("setActionableStepsStatus marks remaining steps done", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Complete helper probe",
      code: `CMP-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    const created = createPackage({
      project_id: project.id,
      title: "Helper package",
    });
    setActionableStepsStatus(created.id, "done");
    expect(packageKpis(getPackage(created.id)!.steps, "2026-02-01").overallPct).toBe(100);
  });
});
