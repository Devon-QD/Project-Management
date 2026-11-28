import { describe, expect, it } from "vitest";

import { addCalendarDays } from "@/modules/contracts/calendar";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { applyTakingOver, issueTakingOverCertificate, referDispute } from "@/modules/contracts/phase3";
import {
  getPrimaryContract,
  listClauseRefs,
  listDnps,
  listEditions,
} from "@/modules/contracts/store";
import { DEMO_PROJECT_ID, ensureDemoFidicContract, ensureDemoSeed } from "@/lib/demo/seed";

describe("FIDIC Phase 3 (calendar days, clause refs)", () => {
  it("starts DNP from TOC using calendar days", () => {
    ensureDemoSeed();
    ensureDemoFidicContract();
    ensureContractLibrary();
    const contract = getPrimaryContract(DEMO_PROJECT_ID);
    expect(contract).toBeTruthy();
    const applied = applyTakingOver({
      contract: contract!,
      orgId: contract!.org_id,
      appliedAt: "2026-01-01",
    });
    expect(applied.clause_ref).toBe("10.1");
    const { dnp } = issueTakingOverCertificate({
      contract: contract!,
      orgId: contract!.org_id,
      event: applied,
      issuedAt: "2026-01-10",
    });
    expect(dnp.expires_at).toBe(addCalendarDays("2026-01-10", dnp.duration_days));
    expect(listDnps(DEMO_PROJECT_ID, contract!.id).some((r) => r.id === dnp.id)).toBe(true);
  });

  it("sets a DAAB decision due date in calendar days", () => {
    ensureDemoSeed();
    ensureDemoFidicContract();
    ensureContractLibrary();
    const contract = getPrimaryContract(DEMO_PROJECT_ID)!;
    const d = referDispute({
      contract,
      orgId: contract.org_id,
      subject: "Valuation of variation",
      referredAt: "2026-03-01",
    });
    expect(d.clause_ref).toMatch(/20\.4|21\.4/);
    expect(d.decision_due_at).toBe(addCalendarDays("2026-03-01", 84));
  });

  it("keeps one clause_ref per edition (1999 DAAB/NOD share 20.4)", () => {
    ensureContractLibrary();
    for (const edition of listEditions()) {
      const refs = listClauseRefs(edition.id).map((c) => c.clause_ref);
      expect(new Set(refs).size).toBe(refs.length);
    }
  });
});
