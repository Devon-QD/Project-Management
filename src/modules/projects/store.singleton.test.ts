import { describe, expect, it } from "vitest";

import {
  lockDemoSeedMode,
  persistGlobal,
  SampleQaProjectError,
} from "@/lib/persistence/state";
import {
  _seedProject,
  archiveProcurementHub,
  BLANK_TEMPLATE_ID,
  createProjectFromWizard,
  getProject,
  isBlankTemplate,
  isBlankTemplateHintDescription,
  listProjects,
  softDeleteProject,
  unarchiveProcurementHub,
  type Project,
} from "@/modules/projects/store";

describe("projects store globalThis singleton", () => {
  it("create and get share the same memory", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Singleton Probe",
      creator: { id: "u1", name: "Tester" },
    });
    expect(getProject(project.id)?.name).toBe("Singleton Probe");
    expect(project.created_by).toBe("u1");
  });

  it("soft-delete several projects hides each from list and get", () => {
    const a = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Bulk Delete A",
      code: `BDA-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    }).project;
    const b = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Bulk Delete B",
      code: `BDB-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    }).project;
    expect(listProjects().some((p) => p.id === a.id)).toBe(true);
    expect(listProjects().some((p) => p.id === b.id)).toBe(true);
    softDeleteProject(a.id);
    softDeleteProject(b.id);
    expect(getProject(a.id)).toBeNull();
    expect(getProject(b.id)).toBeNull();
    expect(listProjects().some((p) => p.id === a.id || p.id === b.id)).toBe(
      false
    );
  });

  it("soft-delete hides project from list and get", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Delete Probe",
      code: `DEL-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    expect(listProjects().some((p) => p.id === project.id)).toBe(true);
    softDeleteProject(project.id);
    expect(getProject(project.id)).toBeNull();
    expect(listProjects().some((p) => p.id === project.id)).toBe(false);
  });

  it("blank template id is stored and detected", () => {
    const { project, templateTasks } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Blank Probe",
      template_id: BLANK_TEMPLATE_ID,
      creator: { id: "u1", name: "Tester" },
    });
    expect(project.template_id).toBe(BLANK_TEMPLATE_ID);
    expect(isBlankTemplate(project.template_id)).toBe(true);
    expect(templateTasks).toEqual([]);
    // Picker hint must not become the project description (imports look empty).
    expect(project.description).toBe("");
    expect(isBlankTemplateHintDescription(project.description)).toBe(false);
    expect(
      isBlankTemplateHintDescription("No preset WBS — add your own tasks")
    ).toBe(true);
    // Truthy template_id alone is not enough — blank still has an id.
    expect(
      Boolean(project.template_id) && !isBlankTemplate(project.template_id)
    ).toBe(false);
  });

  it("hub archive hides from hub flag without deleting the project", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Hub Archive Probe",
      code: `ARC-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    expect(getProject(project.id)?.procurement_hub_archived_at).toBeNull();
    archiveProcurementHub(project.id);
    expect(getProject(project.id)?.procurement_hub_archived_at).toBeTruthy();
    expect(listProjects().some((p) => p.id === project.id)).toBe(true);
    unarchiveProcurementHub(project.id);
    expect(getProject(project.id)?.procurement_hub_archived_at).toBeNull();
  });

  it("seeded id is readable after seed", () => {
    const id = "00000000-0000-4000-8000-000000000777";
    if (!getProject(id)) {
      _seedProject(
        {
          id,
          org_id: "00000000-0000-4000-8000-000000000001",
          code: "SING-01",
          name: "Seeded singleton",
          description: "",
          status: "active",
          client_company_id: null,
          template_id: null,
          start_date: null,
          end_date: null,
          health: "green",
          custom_fields: {},
          created_by: "u1",
          version: 1,
          deleted_at: null,
        } satisfies Project,
        []
      );
    }
    expect(getProject(id)?.code).toBe("SING-01");
  });

  it("refuses QSL/CAP/CMU/DEMO project codes when skipDemoSeed is live", () => {
    const g = persistGlobal();
    const prevMode = g.demoSeedMode;
    g.snapshot = new Map([["projects", [{ id: "p1" }]]]);
    g.initialized = new Set(["projects"]);
    g.demoSeedMode = "unset";
    expect(lockDemoSeedMode()).toBe("live");
    const input = {
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Sample QA probe",
      creator: { id: "u1", name: "Tester" },
    };
    expect(() =>
      createProjectFromWizard({ ...input, code: "QSL-LIVE" })
    ).toThrow(SampleQaProjectError);
    expect(() =>
      createProjectFromWizard({ ...input, code: "CAP-LIVE" })
    ).toThrow(SampleQaProjectError);
    expect(() =>
      createProjectFromWizard({ ...input, code: "CMU-LIVE" })
    ).toThrow(SampleQaProjectError);
    expect(() => createProjectFromWizard({ ...input, code: "DEMO" })).toThrow(
      SampleQaProjectError
    );
    const { project } = createProjectFromWizard({
      ...input,
      name: "Real live probe",
      code: `OK-${Date.now().toString(36)}`,
    });
    expect(getProject(project.id)?.name).toBe("Real live probe");
    _seedProject(
      {
        id: "00000000-0000-4000-8000-000000000778",
        org_id: input.org_id,
        code: "CHAG-99",
        name: "Should not seed on live",
        description: "",
        status: "active",
        client_company_id: null,
        template_id: null,
        start_date: null,
        end_date: null,
        health: "green",
        custom_fields: {},
        created_by: "u1",
        version: 1,
        deleted_at: null,
      } satisfies Project,
      []
    );
    expect(getProject("00000000-0000-4000-8000-000000000778")).toBeNull();
    const flags = g.containers.get("seed_flags");
    if (flags?.kind === "map") {
      flags.value.delete("demo.projects");
      flags.value.delete("demo.sample-qa-projects");
    }
    g.demoSeedMode = prevMode;
  });
});
