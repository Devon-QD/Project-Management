import { describe, expect, it, vi } from "vitest";

const { sessionRef } = vi.hoisted(() => ({
  sessionRef: { current: null as unknown },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/modules/auth/actions", () => ({
  getSession: async () => sessionRef.current,
}));

import { DEMO_ORG_ID, ROLE_IDS } from "@/lib/permissions";
import { createProjectFromWizard } from "@/modules/projects/store";

import { GET } from "./route";

type Role = "Admin" | "Project Manager";

function session(sub: string, role: Role, org_id = DEMO_ORG_ID) {
  return {
    sub,
    email: `${sub}@example.com`,
    full_name: sub,
    org_id,
    role_id: ROLE_IDS[role],
    role_name: role,
    role_ids: [ROLE_IDS[role]],
    role_names: [role],
    status: "active",
    mfa_required: false,
    mfa_ok: true,
    sid: `sid-${sub}`,
    iat: 0,
    exp: 0,
  };
}

function project(org_id: string, creatorId: string) {
  const stamp = crypto.randomUUID().slice(0, 6).toUpperCase();
  return createProjectFromWizard({
    org_id,
    name: `Registers ${stamp}`,
    code: `REG-${stamp}`,
    creator: { id: creatorId, name: creatorId },
  }).project;
}

function get(projectId: string, kind = "claims") {
  return GET(
    new Request(
      `http://127.0.0.1:3000/api/contracts/registers/csv?projectId=${projectId}&kind=${kind}`
    )
  );
}

describe("contract registers CSV", () => {
  const ours = project(DEMO_ORG_ID, "member-pm");

  it("returns 404 to a Project Manager who is not on the project", async () => {
    sessionRef.current = session("outsider-pm", "Project Manager");
    for (const kind of ["claims", "notices", "variations", "certificates"]) {
      const res = await get(ours.id, kind);
      expect(res.status, kind).toBe(404);
    }
  });

  it("still exports for a project member", async () => {
    sessionRef.current = session("member-pm", "Project Manager");
    const res = await get(ours.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
  });

  it("still exports for an Admin of the same company (no membership needed)", async () => {
    sessionRef.current = session("org-admin", "Admin");
    expect((await get(ours.id)).status).toBe(200);
  });

  it("returns 404 for another company's project, even to an Admin", async () => {
    const theirs = project("00000000-0000-0000-0000-00000000beef", "their-pm");
    sessionRef.current = session("org-admin", "Admin");
    expect((await get(theirs.id)).status).toBe(404);
  });

  it("returns 404 for an unknown project and 401 without a session", async () => {
    sessionRef.current = session("org-admin", "Admin");
    expect((await get("no-such-project")).status).toBe(404);
    sessionRef.current = null;
    expect((await get(ours.id)).status).toBe(401);
  });
});
