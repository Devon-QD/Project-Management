import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { ensurePackageDemoSeed } from "@/modules/procurement/packages/store";
import {
  procurementEnabled,
  projectProcurementFootprint,
} from "@/modules/projects/procurement-module";
import {
  createProjectFromWizard,
  getProject,
  setProcurementEnabled,
} from "@/modules/projects/store";

describe("procurementEnabled", () => {
  it("defaults on for existing projects", () => {
    ensureDemoSeed();
    expect(procurementEnabled(getProject(DEMO_PROJECT_ID))).toBe(true);
  });

  it("hides the module when disabled without deleting data", () => {
    ensureDemoSeed();
    ensurePackageDemoSeed();
    const before = projectProcurementFootprint(DEMO_PROJECT_ID).packages;
    expect(before).toBeGreaterThan(0);
    setProcurementEnabled(DEMO_PROJECT_ID, false);
    expect(procurementEnabled(getProject(DEMO_PROJECT_ID))).toBe(false);
    expect(projectProcurementFootprint(DEMO_PROJECT_ID).packages).toBe(before);
    setProcurementEnabled(DEMO_PROJECT_ID, true);
  });

  it("can start off at create", () => {
    ensureDemoSeed();
    const { project } = createProjectFromWizard({
      org_id: "org",
      name: "No procurement",
      creator: { id: "u", name: "U" },
      procurement_enabled: false,
    });
    expect(procurementEnabled(project)).toBe(false);
    expect(projectProcurementFootprint(project.id).total).toBe(0);
  });

  it("turns on for a project that was created with the module off", () => {
    ensureDemoSeed();
    const { project } = createProjectFromWizard({
      org_id: "org",
      name: "Enable later",
      creator: { id: "u", name: "U" },
      procurement_enabled: false,
    });
    expect(procurementEnabled(getProject(project.id))).toBe(false);
    setProcurementEnabled(project.id, true);
    const after = getProject(project.id);
    expect(procurementEnabled(after)).toBe(true);
    expect(after?.procurement_on_schedule).toBe(true);
  });
});