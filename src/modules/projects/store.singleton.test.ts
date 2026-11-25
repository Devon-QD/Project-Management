import { describe, expect, it } from "vitest";

import {
  _seedProject,
  BLANK_TEMPLATE_ID,
  createProjectFromWizard,
  getProject,
  isBlankTemplate,
  listProjects,
  softDeleteProject,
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
    // Truthy template_id alone is not enough — blank still has an id.
    expect(Boolean(project.template_id) && !isBlankTemplate(project.template_id)).toBe(
      false
    );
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
});
