import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionPayload } from "@/lib/auth/session";

vi.mock("server-only", () => ({}));

const { audits, current } = vi.hoisted(() => ({
  audits: [] as { action: string; entity_label?: string | null }[],
  current: { session: null as SessionPayload | null },
}));

vi.mock("@/lib/audit/log", () => ({
  logAudit: async (entry: { action: string; entity_label?: string | null }) => {
    audits.push(entry);
  },
}));

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => current.session,
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

import { ROLE_IDS, SYSTEM_ROLES, type SystemRoleName } from "@/lib/permissions";
import {
  clearLivePermissionMatrix,
  hydrateLivePermissionMatrix,
} from "@/lib/permissions/matrix";
import { createCostCodeAction } from "@/modules/budget/actions";
import { canManageCostCodes } from "@/modules/budget/can-manage-cost-codes";
import { listCostCodes } from "@/modules/budget/store";

function sessionFor(
  role: SystemRoleName,
  over: Partial<SessionPayload> = {}
): SessionPayload {
  return {
    sub: `user-${role}`,
    email: `${role.toLowerCase().replace(/\s+/g, ".")}@example.com`,
    full_name: role,
    org_id: "org-1",
    role_id: ROLE_IDS[role],
    role_name: role,
    status: "active",
    mfa_required: false,
    mfa_ok: true,
    sid: "sid-1",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
    ...over,
  };
}

function costCodeForm(code: string) {
  const fd = new FormData();
  fd.set("code", code);
  fd.set("name", "Gate test");
  fd.set("category", "general");
  return fd;
}

beforeEach(() => {
  audits.length = 0;
  current.session = null;
});

afterEach(() => {
  clearLivePermissionMatrix();
});

describe("canManageCostCodes", () => {
  it("lets only Admin manage cost codes among the default system roles", () => {
    const allowed = SYSTEM_ROLES.filter((role) => canManageCostCodes(sessionFor(role)));
    expect(allowed).toEqual(["Admin"]);
  });

  it("hides the form from the seeded Project Manager", () => {
    expect(canManageCostCodes(sessionFor("Project Manager"))).toBe(false);
  });

  it("allows a dual-role user when one role holds budget.manage", () => {
    const pm = sessionFor("Project Manager", {
      role_ids: [ROLE_IDS["Project Manager"], ROLE_IDS.Admin],
      role_names: ["Project Manager", "Admin"],
    });
    expect(canManageCostCodes(pm)).toBe(true);
  });

  it("follows the live matrix when an org grants budget.manage to PMs", () => {
    hydrateLivePermissionMatrix([
      {
        keys: ["Project Manager", ROLE_IDS["Project Manager"]],
        permissions: [{ key: "budget.manage", scope: "all" }],
      },
    ]);
    expect(canManageCostCodes(sessionFor("Project Manager"))).toBe(true);
  });

  it("denies inactive users and missing sessions", () => {
    expect(canManageCostCodes(sessionFor("Admin", { status: "disabled" }))).toBe(false);
    expect(canManageCostCodes(null)).toBe(false);
  });
});

describe("createCostCodeAction permission gate", () => {
  it("returns an error result for a Project Manager instead of throwing", async () => {
    current.session = sessionFor("Project Manager");
    const before = listCostCodes().length;

    const res = await createCostCodeAction(costCodeForm("GATE-PM"));

    expect(res).toEqual({
      ok: false,
      error: "You don't have permission to add cost codes.",
    });
    expect(listCostCodes().length).toBe(before);
    expect(audits).toContainEqual(
      expect.objectContaining({ action: "permission_denied", entity_label: "budget.manage" })
    );
  });

  it("creates the code for an Admin, matching what the page shows", async () => {
    const admin = sessionFor("Admin");
    current.session = admin;
    expect(canManageCostCodes(admin)).toBe(true);

    const res = await createCostCodeAction(costCodeForm("GATE-ADM"));

    expect(res.ok).toBe(true);
    expect(listCostCodes().some((c) => c.code === "GATE-ADM")).toBe(true);
  });

  it("agrees with the page gate for every system role", async () => {
    for (const [i, role] of SYSTEM_ROLES.entries()) {
      const session = sessionFor(role);
      current.session = session;
      const res = await createCostCodeAction(costCodeForm(`GATE-ROLE-${i}`));
      expect({ role, ok: res.ok }).toEqual({ role, ok: canManageCostCodes(session) });
    }
  });
});
