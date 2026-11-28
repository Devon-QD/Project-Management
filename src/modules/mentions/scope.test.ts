import { describe, expect, it } from "vitest";

import {
  mentionableUserIdsForProject,
  mentionableUsersForProject,
} from "@/modules/mentions/scope";
import {
  addProjectMember,
  createProjectFromWizard,
} from "@/modules/projects/store";

const ORG = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000101";
const SITE = "00000000-0000-4000-8000-000000000103";
const VINCE = "00000000-0000-4000-8000-000000000104";

describe("mentionableUserIdsForProject", () => {
  it("returns team members plus org Admins, not off-roster staff", () => {
    const { project } = createProjectFromWizard({
      org_id: ORG,
      name: `Mention ${crypto.randomUUID().slice(0, 8)}`,
      creator: { id: "pm-owner", name: "Pat" },
    });
    addProjectMember({
      project_id: project.id,
      user_id: SITE,
      user_name: "Sara Site",
      project_role: "member",
    });
    const ids = mentionableUserIdsForProject(project.id, ORG);
    expect(ids).toEqual(expect.arrayContaining(["pm-owner", SITE, ADMIN]));
    expect(ids).not.toContain(VINCE);

    const people = mentionableUsersForProject(project.id, ORG);
    expect(people.map((p) => p.id)).toEqual(
      expect.arrayContaining([SITE, ADMIN])
    );
    expect(people.map((p) => p.id)).not.toContain(VINCE);
    expect(people.find((p) => p.id === SITE)?.member).toBe(true);
    expect(people.find((p) => p.id === ADMIN)?.member).toBe(false);
  });
});
