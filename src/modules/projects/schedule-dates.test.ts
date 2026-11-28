import { describe, expect, it } from "vitest";

import { fillEmptyProjectDatesFromSchedule } from "@/modules/projects/schedule-dates";
import { createProjectFromWizard, getProject } from "@/modules/projects/store";
import { createTask } from "@/modules/tasks/store";

function project(name: string, dates?: { start_date?: string | null; end_date?: string | null }) {
  return createProjectFromWizard({
    org_id: "org-1",
    name,
    creator: { id: "user-1", name: "Pat" },
    ...dates,
  }).project;
}

describe("fillEmptyProjectDatesFromSchedule", () => {
  it("copies live task dates onto a project with empty start/finish", () => {
    const p = project("Empty dates");
    createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Root",
      start_date: "2026-04-23",
      end_date: "2027-10-22",
    });
    createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Later leaf",
      start_date: "2026-06-01",
      end_date: "2026-06-30",
    });
    expect(fillEmptyProjectDatesFromSchedule(p.id)).toEqual({ updated: 1 });
    expect(getProject(p.id)?.start_date).toBe("2026-04-23");
    expect(getProject(p.id)?.end_date).toBe("2027-10-22");
  });

  it("does not overwrite wizard dates or invent dates with no schedule", () => {
    const kept = project("Kept", {
      start_date: "2026-01-06",
      end_date: "2026-04-30",
    });
    createTask({
      org_id: "org-1",
      project_id: kept.id,
      title: "Other span",
      start_date: "2026-04-23",
      end_date: "2027-10-22",
    });
    const blank = project("No tasks");
    expect(fillEmptyProjectDatesFromSchedule(kept.id).updated).toBe(0);
    expect(fillEmptyProjectDatesFromSchedule(blank.id).updated).toBe(0);
    expect(getProject(kept.id)?.start_date).toBe("2026-01-06");
    expect(getProject(kept.id)?.end_date).toBe("2026-04-30");
    expect(getProject(blank.id)?.start_date).toBeNull();
    expect(getProject(blank.id)?.end_date).toBeNull();
  });
});
