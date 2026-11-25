import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { PROCUREMENT_PHASES } from "@/modules/procurement/packages/phases";
import {
  DEMO_PACKAGE_TITLE,
  ensurePackageDemoSeed,
  listPackages,
  phaseProgress,
} from "@/modules/procurement/packages/store";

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
