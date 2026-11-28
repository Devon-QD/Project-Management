import { randomUUID } from "node:crypto";

import { nextSequence, persistGlobal, touch } from "@/lib/persistence/state";
import { todayIsoAst } from "@/modules/contracts/calendar";
import { contractExposure } from "@/modules/contracts/exposure";
import {
  applyTakingOver,
  issueTakingOverCertificate,
} from "@/modules/contracts/phase3";
import {
  getPrimaryContract,
  listCertificates,
  listCompletionEvents,
  listDnps,
  upsertCertificate,
  type ContractCompletionEvent,
  type ContractDnp,
  type ContractPaymentCertificate,
} from "@/modules/contracts/store";

export type FidicCloseOutPreview = {
  hasContract: boolean;
  reference: string | null;
  tocIssued: boolean;
  dnpRunning: boolean;
  retentionHeld: number;
  currency: string;
};

export type FidicCloseOut = {
  skipped: "no_contract" | null;
  toc: ContractCompletionEvent | null;
  dnp: ContractDnp | null;
  completionCert: ContractPaymentCertificate | null;
  finalCert: ContractPaymentCertificate | null;
  retentionHeld: number;
  firstHalfRelease: number;
  remainingRetention: number;
};

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function emptyCloseOut(skipped: FidicCloseOut["skipped"]): FidicCloseOut {
  return {
    skipped,
    toc: null,
    dnp: null,
    completionCert: null,
    finalCert: null,
    retentionHeld: 0,
    firstHalfRelease: 0,
    remainingRetention: 0,
  };
}

function kickCloseOut() {
  touch("contract_completion_events");
  touch("contract_dnps");
  touch("contract_payment_certificates");
  touch("contract_deadlines");
  persistGlobal().kick?.();
}

/** DISPLAY of what Mark complete will do. No writes. */
export function previewFidicCloseOut(projectId: string): FidicCloseOutPreview {
  const contract = getPrimaryContract(projectId);
  if (!contract) {
    return {
      hasContract: false,
      reference: null,
      tocIssued: false,
      dnpRunning: false,
      retentionHeld: 0,
      currency: "TTD",
    };
  }
  const events = listCompletionEvents(projectId, contract.id);
  const dnps = listDnps(projectId, contract.id);
  return {
    hasContract: true,
    reference: contract.reference,
    tocIssued: events.some((e) => e.status === "issued"),
    dnpRunning: dnps.some(
      (d) => d.status === "running" || d.status === "expired"
    ),
    retentionHeld: Math.max(0, contractExposure(projectId).retentionHeld),
    currency: contract.currency ?? "TTD",
  };
}

/**
 * Taking-Over + DNP clock + retention/final account drafts from live held
 * retention only. Idempotent. Does not invent amounts or contracts.
 */
export function closeOutFidicOnComplete(
  projectId: string,
  issuedAt = todayIsoAst()
): FidicCloseOut {
  const contract = getPrimaryContract(projectId);
  if (!contract) return emptyCloseOut("no_contract");

  const events = listCompletionEvents(projectId, contract.id);
  let issued = events.find((e) => e.status === "issued") ?? null;
  const dnps = listDnps(projectId, contract.id);
  const issuedId = issued?.id;
  let dnp: ContractDnp | null = issuedId
    ? (dnps.find((d) => d.taking_over_id === issuedId) ?? dnps[0] ?? null)
    : (dnps[0] ?? null);

  if (!issued) {
    const applied =
      events.find((e) => e.status === "applied") ??
      applyTakingOver({
        contract,
        orgId: contract.org_id,
        appliedAt: issuedAt,
        notes: "Mark project complete",
      });
    const result = issueTakingOverCertificate({
      contract,
      orgId: contract.org_id,
      event: applied,
      issuedAt,
    });
    issued = result.event;
    dnp = result.dnp;
  } else if (!dnp) {
    const result = issueTakingOverCertificate({
      contract,
      orgId: contract.org_id,
      event: issued,
      issuedAt: issued.issued_at ?? issuedAt,
    });
    dnp = result.dnp;
  }

  const held = Math.max(0, contractExposure(projectId).retentionHeld);
  const certs = listCertificates(projectId, contract.id);
  let completion = certs.find((c) => c.kind === "completion") ?? null;
  let finalCert = certs.find((c) => c.kind === "final") ?? null;
  const firstHalf = held > 0 ? round2(held / 2) : 0;
  const remaining = held > 0 ? round2(held - firstHalf) : 0;

  if (held > 0 && !completion && firstHalf > 0) {
    const n = nextSequence(`cpc-${contract.id}`, 1);
    completion = upsertCertificate({
      id: randomUUID(),
      org_id: contract.org_id,
      contract_id: contract.id,
      project_id: projectId,
      statement_id: null,
      kind: "completion",
      number: `CPC-${String(n).padStart(3, "0")}`,
      statement_received_at: issuedAt,
      certify_due_at: null,
      certified_at: null,
      amount_certified_base: firstHalf,
      retention_base: -firstHalf,
      advance_recovery_base: 0,
      delay_damages_base: 0,
      pay_due_at: null,
      paid_at: null,
      paid_amount_base: null,
      currency: contract.currency ?? "TTD",
      status: "draft",
      lines: [
        {
          line_type: "retention",
          description:
            "First half retention release (Cl. 14.9) on Taking-Over",
          amount_base: firstHalf,
        },
      ],
    });
  }

  if (remaining > 0 && !finalCert) {
    const n = nextSequence(`fpc-${contract.id}`, 1);
    finalCert = upsertCertificate({
      id: randomUUID(),
      org_id: contract.org_id,
      contract_id: contract.id,
      project_id: projectId,
      statement_id: null,
      kind: "final",
      number: `FPC-${String(n).padStart(3, "0")}`,
      statement_received_at: issuedAt,
      certify_due_at: dnp?.performance_cert_due_at ?? null,
      certified_at: null,
      amount_certified_base: remaining,
      retention_base: -remaining,
      advance_recovery_base: 0,
      delay_damages_base: 0,
      pay_due_at: null,
      paid_at: null,
      paid_amount_base: null,
      currency: contract.currency ?? "TTD",
      status: "draft",
      lines: [
        {
          line_type: "retention",
          description:
            "Remaining retention after DNP / Performance Certificate (Cl. 14.9, 14.11)",
          amount_base: remaining,
        },
      ],
    });
  }

  kickCloseOut();
  return {
    skipped: null,
    toc: issued,
    dnp,
    completionCert: completion,
    finalCert,
    retentionHeld: held,
    firstHalfRelease: firstHalf,
    remainingRetention: remaining,
  };
}
