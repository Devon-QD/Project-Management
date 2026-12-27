import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { SessionPayload } from "@/lib/auth/session";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { ROLE_IDS } from "@/lib/permissions";
import { listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import { portfolioRows, portfolioTotals } from "@/modules/portfolio/portfolio";
import { _seedProject, type Project } from "@/modules/projects/store";

const ORG = "00000000-0000-4000-8000-000000000001";
const as = (role: keyof typeof ROLE_IDS, sub = randomUUID()) =>
  ({
    sub,
    email: `${sub}@example.test`,
    full_name: role,
    org_id: ORG,
    role_id: ROLE_IDS[role],
    role_name: role,
    status: "active",
  }) as SessionPayload;

describe("portfolio", () => {
  it("adds up money for an Admin and hides projects from people not on them", () => {
    const id = randomUUID();
    _seedProject(
      { id, org_id: ORG, code: "PF-1", name: "Portfolio test", status: "active", deleted_at: null } as unknown as Project,
      []
    );
    ensureDemoSeed();
    upsertBudgetLine({
      org_id: ORG,
      project_id: id,
      cost_code_id: listCostCodes()[0]!.id,
      original_amount_base: 1000,
    } as Parameters<typeof upsertBudgetLine>[0]);

    const rows = portfolioRows(as("Admin"));
    const mine = rows.find((r) => r.id === id)!;
    expect(mine.cost?.budget).toBe(1000);
    expect(mine.health).toBe("na");
    const totals = portfolioTotals(rows);
    expect(totals.projects).toBe(rows.length);
    expect(totals.budget).toBeGreaterThanOrEqual(1000);

    expect(portfolioRows(as("Viewer")).some((r) => r.id === id)).toBe(false);
  });
});
