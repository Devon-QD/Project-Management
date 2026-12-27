import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { ROLE_IDS } from "@/lib/permissions";

const { who } = vi.hoisted(() => ({ who: { session: {} as Record<string, unknown> } }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/modules/auth/actions", () => ({ requireSession: async () => who.session }));
vi.mock("@/lib/audit/log", () => ({ logAudit: async () => undefined }));

import { DEMO_PROJECT_ID, ensureDemoFidicContract, ensureDemoSeed } from "@/lib/demo/seed";
import { saveClaimValueAction, settleClaimAction } from "@/modules/contracts/actions";
import { contractExposure } from "@/modules/contracts/exposure";
import { getClaim, getPrimaryContract, upsertClaim } from "@/modules/contracts/store";

const form = (v: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  return fd;
};

describe("a claim's value", () => {
  it("counts what is claimed, then what was agreed, and closes once", async () => {
    ensureDemoSeed();
    ensureDemoFidicContract();
    who.session = {
      sub: "admin",
      org_id: "00000000-0000-4000-8000-000000000001",
      email: "a@example.test",
      full_name: "A",
      role_id: ROLE_IDS.Admin,
      role_name: "Admin",
      status: "active",
    };
    const contract = getPrimaryContract(DEMO_PROJECT_ID)!;
    const id = randomUUID();
    upsertClaim({
      id,
      org_id: contract.org_id,
      contract_id: contract.id,
      project_id: DEMO_PROJECT_ID,
      number: "CLM-900",
      claimant: "contractor",
      kind: "both",
      event_summary: "Late access",
      aware_date: "2026-11-01",
      status: "open",
    });
    const before = contractExposure(DEMO_PROJECT_ID);
    expect((await saveClaimValueAction(DEMO_PROJECT_ID, id, form({ amount: "abc" }))).ok).toBe(false);
    expect(
      (await saveClaimValueAction(DEMO_PROJECT_ID, id, form({ amount: "1000", days: "10", detailed_submitted_at: "2026-11-20" }))).ok
    ).toBe(true);
    expect(getClaim(id)).toMatchObject({ status: "submitted", claimed_amount_base: 1000, claimed_days: 10 });
    expect(contractExposure(DEMO_PROJECT_ID).claimsWorst - before.claimsWorst).toBe(1000);

    expect((await settleClaimAction(DEMO_PROJECT_ID, id, form({ outcome: "agreed" }))).ok).toBe(false);
    expect((await settleClaimAction(DEMO_PROJECT_ID, id, form({ outcome: "agreed", amount: "400", days: "5" }))).ok).toBe(true);
    const after = contractExposure(DEMO_PROJECT_ID);
    expect(after.claimsWorst - before.claimsWorst).toBe(400);
    expect(after.claimsLikely - before.claimsLikely).toBe(400);
    expect((await settleClaimAction(DEMO_PROJECT_ID, id, form({ outcome: "rejected" }))).ok).toBe(false);
    // Not reachable through another project's id.
    expect((await saveClaimValueAction(randomUUID(), id, form({ amount: "1" }))).ok).toBe(false);
  });
});
