import { randomUUID } from "node:crypto";

import { addCalendarDays } from "@/modules/contracts/calendar";
import { ensureDeadline } from "@/modules/contracts/deadlines";
import { resolveRule } from "@/modules/contracts/resolve";
import { nextSequence } from "@/lib/persistence/state";
import {
  getEdition,
  upsertCompletionEvent,
  upsertDnp,
  upsertDispute,
  type ContractCompletionEvent,
  type ContractDnp,
  type ContractDispute,
  type ProjectContract,
} from "@/modules/contracts/store";

export function applyTakingOver(input: {
  contract: ProjectContract;
  orgId: string;
  appliedAt: string;
  notes?: string | null;
}): ContractCompletionEvent {
  const row: ContractCompletionEvent = {
    id: randomUUID(),
    org_id: input.orgId,
    contract_id: input.contract.id,
    project_id: input.contract.project_id,
    kind: "application",
    number: `TOC-${String(nextSequence("contracts.toc")).padStart(3, "0")}`,
    applied_at: input.appliedAt,
    issued_at: null,
    clause_ref: "10.1",
    status: "applied",
    notes: input.notes ?? null,
  };
  upsertCompletionEvent(row);
  ensureDeadline({
    contract: input.contract,
    projectId: input.contract.project_id,
    orgId: input.orgId,
    sourceType: "contract_completion_event",
    sourceId: row.id,
    ruleKey: "toc_issue",
    anchorDate: input.appliedAt,
    anchorEventKey: "taking_over_applied",
  });
  return row;
}

export function issueTakingOverCertificate(input: {
  contract: ProjectContract;
  orgId: string;
  event: ContractCompletionEvent;
  issuedAt: string;
}): { event: ContractCompletionEvent; dnp: ContractDnp } {
  const event: ContractCompletionEvent = {
    ...input.event,
    kind: "taking_over",
    issued_at: input.issuedAt,
    status: "issued",
  };
  upsertCompletionEvent(event);

  const dnpDays =
    resolveRule(input.contract, "dnp_duration", input.issuedAt)?.value ?? 365;
  const pcDays =
    resolveRule(input.contract, "performance_certificate", input.issuedAt)?.value ??
    28;
  const expires = addCalendarDays(input.issuedAt, dnpDays);
  const dnp: ContractDnp = {
    id: randomUUID(),
    org_id: input.orgId,
    contract_id: input.contract.id,
    project_id: input.contract.project_id,
    taking_over_id: event.id,
    start_date: input.issuedAt,
    duration_days: dnpDays,
    expires_at: expires,
    performance_cert_due_at: addCalendarDays(expires, pcDays),
    performance_cert_issued_at: null,
    status: "running",
    clause_ref: "11.1",
  };
  upsertDnp(dnp);
  ensureDeadline({
    contract: input.contract,
    projectId: input.contract.project_id,
    orgId: input.orgId,
    sourceType: "contract_dnp",
    sourceId: dnp.id,
    ruleKey: "dnp_duration",
    anchorDate: input.issuedAt,
    anchorEventKey: "toc_issued",
  });
  return { event, dnp };
}

export function referDispute(input: {
  contract: ProjectContract;
  orgId: string;
  subject: string;
  referredAt: string;
  kind?: ContractDispute["kind"];
}): ContractDispute {
  const daabDays =
    resolveRule(input.contract, "daab_decision", input.referredAt)?.value ?? 84;
  const nodDays =
    resolveRule(input.contract, "nod_after_decision", input.referredAt)?.value ?? 28;
  const amicableDays =
    resolveRule(input.contract, "amicable_settlement", input.referredAt)?.value ??
    28;
  const year = getEdition(input.contract.edition_id)?.published_year ?? 2017;
  const row: ContractDispute = {
    id: randomUUID(),
    org_id: input.orgId,
    contract_id: input.contract.id,
    project_id: input.contract.project_id,
    number: `DSP-${String(nextSequence("contracts.dispute")).padStart(3, "0")}`,
    kind: input.kind ?? (year >= 2017 ? "daab" : "dab"),
    clause_ref: year >= 2017 ? "21.4.3" : "20.4",
    subject: input.subject,
    referred_at: input.referredAt,
    decision_due_at: addCalendarDays(input.referredAt, daabDays),
    decided_at: null,
    nod_due_at: addCalendarDays(input.referredAt, daabDays + nodDays),
    nod_issued_at: null,
    amicable_until: addCalendarDays(input.referredAt, daabDays + nodDays + amicableDays),
    status: "referred",
  };
  upsertDispute(row);
  ensureDeadline({
    contract: input.contract,
    projectId: input.contract.project_id,
    orgId: input.orgId,
    sourceType: "contract_dispute",
    sourceId: row.id,
    ruleKey: "daab_decision",
    anchorDate: input.referredAt,
    anchorEventKey: "dispute_referred",
  });
  return row;
}
