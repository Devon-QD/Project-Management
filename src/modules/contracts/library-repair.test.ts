import { describe, expect, it } from "vitest";

import { persistentArray } from "@/lib/persistence/state";
import { ensureContractLibrary } from "@/modules/contracts/library";

describe("contract library repair", () => {
  it("re-seeds rules lost on live DBs without duplicating the library", () => {
    ensureContractLibrary();
    const rules = persistentArray<{ id: string; clause_ref_id?: string | null }>("contract_rules", () => []);
    const families = persistentArray<{ id: string }>("contract_families", () => []);
    const clauseRefs = persistentArray<{ id: string }>("contract_clause_refs", () => []);
    const ruleCount = rules.length;
    const familyCount = families.length;
    expect(ruleCount).toBeGreaterThan(0);

    rules.splice(0, rules.length); // what the old FK quarantine left behind
    ensureContractLibrary();

    expect(rules.length).toBe(ruleCount);
    expect(families.length).toBe(familyCount);
    expect(new Set(rules.map((r) => r.id)).size).toBe(rules.length);
    // Every rule's clause exists (no dangling FK after dedupe).
    const clauseIds = new Set(clauseRefs.map((c) => c.id));
    expect(rules.filter((r) => r.clause_ref_id && !clauseIds.has(r.clause_ref_id))).toEqual([]);
  });
});
