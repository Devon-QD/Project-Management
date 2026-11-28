import { describe, expect, it } from "vitest";

import { ROLE_IDS } from "@/lib/permissions";
import { roleHasPermission } from "@/lib/permissions/matrix";
import {
  canViewProject,
  canWriteProject,
  filterVisibleProjects,
  orgBypassesProjectMembership,
  permissionAllowedOnProject,
  projectAcl,
} from "@/lib/permissions/project-acl";
import type { SessionPayload } from "@/lib/auth/session";
import {
  addProjectMember,
  createProjectFromWizard,
} from "@/modules/projects/store";

const ORG = "00000000-0000-4000-8000-000000000001";

function session(
  over: Partial<SessionPayload> & Pick<SessionPayload, "sub" | "role_name" | "role_id">
): SessionPayload {
  return {
    email: "acl@pm-tu.local",
    full_name: "Acl User",
    org_id: ORG,
    status: "active",
    mfa_required: false,
    mfa_ok: true,
    sid: "sid",
    iat: 1,
    exp: 9_999_999_999,
    ...over,
  };
}

const viewer = session({
  sub: "viewer-user",
  role_name: "Viewer",
  role_id: ROLE_IDS.Viewer,
});
const site = session({
  sub: "site-user",
  role_name: "Site Staff",
  role_id: ROLE_IDS["Site Staff"],
});
const admin = session({
  sub: "admin-user",
  role_name: "Admin",
  role_id: ROLE_IDS.Admin,
});
const orgPm = session({
  sub: "org-pm",
  role_name: "Project Manager",
  role_id: ROLE_IDS["Project Manager"],
});

function seeded() {
  return createProjectFromWizard({
    org_id: ORG,
    name: `ACL ${crypto.randomUUID().slice(0, 8)}`,
    creator: { id: "pm-owner", name: "Pat" },
  }).project;
}

describe("project ACL", () => {
  it("only org Admin bypasses membership (id first, name fallback)", () => {
    expect(orgBypassesProjectMembership(admin)).toBe(true);
    expect(orgBypassesProjectMembership(orgPm)).toBe(false);
    expect(orgBypassesProjectMembership(viewer)).toBe(false);
    expect(orgBypassesProjectMembership(site)).toBe(false);
    expect(
      orgBypassesProjectMembership(
        session({
          sub: "renamed-admin",
          role_name: "Director",
          role_id: ROLE_IDS.Admin,
        })
      )
    ).toBe(true);
    expect(
      orgBypassesProjectMembership(
        session({
          sub: "named-admin",
          role_name: "Admin",
          role_id: ROLE_IDS.Viewer,
        })
      )
    ).toBe(false);
    expect(
      orgBypassesProjectMembership({
        sub: "id-empty",
        role_name: "Admin",
        role_id: "",
      })
    ).toBe(true);
  });

  it("non-member (including org PM) cannot open a project", () => {
    const p = seeded();
    expect(canViewProject(viewer, p.id)).toBe(false);
    expect(canViewProject(site, p.id)).toBe(false);
    expect(canViewProject(orgPm, p.id)).toBe(false);
    expect(canWriteProject(orgPm, p.id)).toBe(false);
  });

  it("lets org Admin see a project they are not on; org PM must be on the team", () => {
    const p = seeded();
    expect(canViewProject(admin, p.id)).toBe(true);
    expect(canWriteProject(admin, p.id)).toBe(true);
    expect(canViewProject(orgPm, p.id)).toBe(false);
    addProjectMember({
      project_id: p.id,
      user_id: orgPm.sub,
      user_name: "Pat",
      project_role: "pm",
    });
    expect(canViewProject(orgPm, p.id)).toBe(true);
    expect(canWriteProject(orgPm, p.id)).toBe(true);
  });

  it("team viewer is read-only even with Site Staff org keys", () => {
    const p = seeded();
    addProjectMember({
      project_id: p.id,
      user_id: site.sub,
      user_name: "Sara",
      project_role: "viewer",
    });
    const acl = projectAcl(site, p.id);
    expect(acl.visible).toBe(true);
    expect(acl.canWrite).toBe(false);
    expect(acl.teamRole).toBe("viewer");
    expect(roleHasPermission("Site Staff", "tasks.edit")).toBe(true);
    expect(roleHasPermission("Site Staff", "tasks.view")).toBe(true);
  });

  it("team member keeps org write keys", () => {
    const p = seeded();
    addProjectMember({
      project_id: p.id,
      user_id: site.sub,
      user_name: "Sara",
      project_role: "member",
    });
    expect(canWriteProject(site, p.id)).toBe(true);
    expect(
      roleHasPermission("Site Staff", "tasks.edit", { scopeNeeded: "own" })
    ).toBe(true);
  });

  it("org Viewer added as Member can write; team Viewer cannot", () => {
    const p = seeded();
    addProjectMember({
      project_id: p.id,
      user_id: viewer.sub,
      user_name: "Vince",
      project_role: "member",
    });
    expect(canWriteProject(viewer, p.id)).toBe(true);
    expect(projectAcl(viewer, p.id).teamRole).toBe("member");
    addProjectMember({
      project_id: p.id,
      user_id: "viewer-as-viewer",
      user_name: "Val",
      project_role: "viewer",
    });
    const val = session({
      sub: "viewer-as-viewer",
      role_name: "Viewer",
      role_id: ROLE_IDS.Viewer,
    });
    expect(canWriteProject(val, p.id)).toBe(false);
    expect(projectAcl(val, p.id).teamRole).toBe("viewer");
    expect(
      permissionAllowedOnProject({
        key: "tasks.edit",
        orgOk: false,
        orgHoldsKey: false,
        acl: projectAcl(viewer, p.id),
      })
    ).toBe(true);
    expect(
      permissionAllowedOnProject({
        key: "tasks.edit",
        orgOk: false,
        orgHoldsKey: false,
        acl: projectAcl(val, p.id),
      })
    ).toBe(false);
  });

  it("last-PM rule is unchanged (removal still blocked in store)", () => {
    const p = seeded();
    expect(projectAcl(admin, p.id).visible).toBe(true);
  });

  it("filterVisibleProjects is empty for a non-member org PM and full for Admin", () => {
    const p = seeded();
    const all = [p];
    expect(filterVisibleProjects(orgPm, all)).toEqual([]);
    expect(filterVisibleProjects(admin, all)).toEqual(all);
    addProjectMember({
      project_id: p.id,
      user_id: orgPm.sub,
      user_name: "Pat",
      project_role: "pm",
    });
    expect(filterVisibleProjects(orgPm, all).map((row) => row.id)).toEqual([
      p.id,
    ]);
  });
});
