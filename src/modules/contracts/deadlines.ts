import { randomUUID } from "node:crypto";

import { persistentArray } from "@/lib/persistence/state";
import { addCalendarDays } from "@/modules/contracts/calendar";
import { isDeadlineOurs, resolveRule } from "@/modules/contracts/resolve";
import {
  findOpenDeadline,
  listDeadlines,
  upsertDeadline,
  type ContractDeadline,
  type ProjectContract,
} from "@/modules/contracts/store";

export function computeDueDate(
  anchorIso: string,
  days: number,
  direction: "after" | "before"
): string {
  return addCalendarDays(anchorIso, direction === "before" ? -days : days);
}

export function ensureDeadline(input: {
  contract: ProjectContract;
  projectId: string;
  orgId: string;
  sourceType: string;
  sourceId: string;
  ruleKey: string;
  anchorDate: string;
  anchorEventKey: string;
}): ContractDeadline | null {
  const existing = findOpenDeadline(
    input.contract.id,
    input.sourceType,
    input.sourceId,
    input.ruleKey
  );
  if (existing) return existing;

  const resolved = resolveRule(input.contract, input.ruleKey, input.anchorDate);
  if (!resolved || resolved.value == null) return null;

  const rule = resolved.rule;
  const due = computeDueDate(
    input.anchorDate,
    resolved.value,
    rule.offset_direction ?? "after"
  );

  const row: ContractDeadline = {
    id: randomUUID(),
    org_id: input.orgId,
    contract_id: input.contract.id,
    project_id: input.projectId,
    source_type: input.sourceType,
    source_id: input.sourceId,
    rule_key: input.ruleKey,
    rule_id: rule.id,
    parameter_id: resolved.parameterId ?? null,
    clause_ref_id: rule.clause_ref_id ?? null,
    anchor_date: input.anchorDate,
    due_date: due,
    responsible_role_key: rule.responsible_role_key ?? null,
    responsible_side: rule.responsible_side ?? null,
    is_ours: isDeadlineOurs(input.contract, rule.responsible_side),
    consequence: rule.consequence ?? null,
    status: "open",
    met_at: null,
    waived_reason: null,
    computed_from: {
      value: resolved.value,
      unit: resolved.unit,
      source: resolved.source,
      anchor_event: input.anchorEventKey,
      rule_version: rule.version,
    },
    superseded_by_id: null,
    dates_locked: false,
    alerted: [],
    extra: { alerted: [], dates_locked: false },
  };
  upsertDeadline(row);
  return row;
}

function allDeadlines() {
  return persistentArray<ContractDeadline>("contract_deadlines", () => []);
}

export function markDeadlineMet(deadlineId: string) {
  const row = allDeadlines().find((d) => d.id === deadlineId);
  if (!row || row.status !== "open") return;
  row.status = "met";
  row.met_at = new Date().toISOString();
  upsertDeadline(row);
}

export function openDeadlinesForClaim(contractId: string, claimId: string) {
  return listDeadlines(contractId).filter(
    (d) => d.source_type === "contract_claim" && d.source_id === claimId
  );
}