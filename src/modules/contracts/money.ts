import { randomUUID } from "node:crypto";

import { addCalendarDays } from "@/modules/contracts/calendar";
import { ensureDeadline, markDeadlineMet } from "@/modules/contracts/deadlines";
import { generateTaskForDeadline } from "@/modules/contracts/task-generator";
import {
  findOpenDeadline,
  getContract,
  listCompletionDates,
  type ContractPaymentCertificate,
  type ContractSecurity,
  type ProjectContract,
  upsertCertificate,
  upsertCompletionDate,
  upsertSecurity,
} from "@/modules/contracts/store";
import { nextSequence } from "@/lib/persistence/state";
import { listTasks } from "@/modules/tasks/store";
import { createBaseline } from "@/modules/schedule/baselines";
import { baselineFigures } from "@/modules/schedule/baseline-figures";
import type { ChangeOrder } from "@/modules/field-control/store";
import type { PaymentApplication } from "@/modules/scale/store";

export function onStatementSubmitted(input: {
  contract: ProjectContract;
  statement: PaymentApplication;
  orgId: string;
  receivedAt: string;
}) {
  const { contract, statement } = input;
  const ipc = ensureDeadline({
    contract,
    projectId: statement.project_id,
    orgId: input.orgId,
    sourceType: "payment_application",
    sourceId: statement.id,
    ruleKey: "payment.ipc.engineer",
    anchorDate: input.receivedAt,
    anchorEventKey: "statement_submitted",
  });
  if (ipc) generateTaskForDeadline(contract, ipc, "statement_submitted");

  const pay = ensureDeadline({
    contract,
    projectId: statement.project_id,
    orgId: input.orgId,
    sourceType: "payment_application",
    sourceId: statement.id,
    ruleKey: "payment.pay.employer",
    anchorDate: input.receivedAt,
    anchorEventKey: "statement_submitted",
  });
  if (pay) generateTaskForDeadline(contract, pay, "statement_submitted");

  return { ipc, pay };
}

export function draftCertificateFromStatement(input: {
  contract: ProjectContract;
  statement: PaymentApplication;
  orgId: string;
  kind?: ContractPaymentCertificate["kind"];
}): ContractPaymentCertificate {
  const received =
    input.statement.received_at ??
    input.statement.submitted_at ??
    new Date().toISOString().slice(0, 10);
  const { ipc, pay } = onStatementSubmitted({
    contract: input.contract,
    statement: input.statement,
    orgId: input.orgId,
    receivedAt: received,
  });
  const n = nextSequence(`ipc-${input.contract.id}`, 1);
  const row: ContractPaymentCertificate = {
    id: randomUUID(),
    org_id: input.orgId,
    contract_id: input.contract.id,
    project_id: input.statement.project_id,
    statement_id: input.statement.id,
    kind: input.kind ?? (input.statement.statement_kind === "advance" ? "advance" : "interim"),
    number: `IPC-${String(n).padStart(3, "0")}`,
    statement_received_at: received,
    certify_due_at: ipc?.due_date ?? null,
    certified_at: null,
    amount_certified_base: input.statement.amount_base,
    retention_base: input.statement.retention_base,
    advance_recovery_base: 0,
    delay_damages_base: 0,
    pay_due_at: pay?.due_date ?? null,
    paid_at: null,
    paid_amount_base: null,
    currency: input.statement.currency ?? input.contract.currency ?? "TTD",
    status: "draft",
    lines: [
      {
        line_type: "measured_work",
        description: `Statement ${input.statement.number}`,
        amount_base: input.statement.amount_base,
      },
      {
        line_type: "retention",
        description: "Retention withheld",
        amount_base: -input.statement.retention_base,
      },
    ],
  };
  upsertCertificate(row);
  return row;
}

export function certifyCertificate(
  cert: ContractPaymentCertificate,
  certifiedAt: string
) {
  const next: ContractPaymentCertificate = {
    ...cert,
    certified_at: certifiedAt,
    status: "certified",
  };
  upsertCertificate(next);
  if (cert.statement_id) {
    const d = findOpenDeadline(
      cert.contract_id,
      "payment_application",
      cert.statement_id,
      "payment.ipc.engineer"
    );
    if (d) markDeadlineMet(d.id);
  }
  return next;
}

export function recordCertificatePaid(
  cert: ContractPaymentCertificate,
  paidAt: string,
  paidAmount: number
) {
  const next: ContractPaymentCertificate = {
    ...cert,
    paid_at: paidAt,
    paid_amount_base: paidAmount,
    status: "paid",
  };
  upsertCertificate(next);
  if (cert.statement_id) {
    const d = findOpenDeadline(
      cert.contract_id,
      "payment_application",
      cert.statement_id,
      "payment.pay.employer"
    );
    if (d) markDeadlineMet(d.id);
  }
  return next;
}

export function onVariationInstructed(input: {
  contract: ProjectContract;
  variation: ChangeOrder;
  orgId: string;
  instructedAt: string;
}) {
  const deadline = ensureDeadline({
    contract: input.contract,
    projectId: input.variation.project_id,
    orgId: input.orgId,
    sourceType: "change_order",
    sourceId: input.variation.id,
    ruleKey: "variation.proposal.contractor",
    anchorDate: input.instructedAt,
    anchorEventKey: "variation_instructed",
  });
  if (deadline) {
    generateTaskForDeadline(input.contract, deadline, "variation_instructed");
  }
  return deadline;
}

export function grantExtensionOfTime(input: {
  contract: ProjectContract;
  orgId: string;
  daysGranted: number;
  approvedAt: string;
  claimId?: string | null;
  changeOrderId?: string | null;
  notes?: string | null;
}) {
  const contract = getContract(input.contract.id) ?? input.contract;
  const prior = listCompletionDates(contract.id);
  const originalDays = contract.time_for_completion_days ?? 0;
  const grantedSoFar = prior.reduce((s, r) => s + r.days_granted, 0);
  const totalDays = originalDays + grantedSoFar + input.daysGranted;
  const start = contract.commencement_date;
  const newDate = start ? addCalendarDays(start, totalDays) : input.approvedAt;

  const tasks = listTasks(contract.project_id);
  const n = nextSequence(`eot-${contract.id}`, 1);
  const number = `EOT-${String(n).padStart(2, "0")}`;
  const baseline = createBaseline(
    contract.project_id,
    `${number} approved (+${input.daysGranted} d)`,
    tasks,
    // The EOT programme keeps its durations, work and cost too (1.38).
    { kind: "eot", contract_id: contract.id, figures: baselineFigures(contract.project_id, tasks) }
  );

  const row = upsertCompletionDate({
    id: randomUUID(),
    org_id: input.orgId,
    contract_id: contract.id,
    project_id: contract.project_id,
    section_id: null,
    claim_id: input.claimId ?? null,
    change_order_id: input.changeOrderId ?? null,
    number,
    days_granted: input.daysGranted,
    new_completion_date: newDate,
    approved_at: input.approvedAt,
    baseline_id: baseline.id,
    notes: input.notes ?? null,
  });
  return { row, baseline };
}

export function currentTimeForCompletion(contract: ProjectContract) {
  const granted = listCompletionDates(contract.id).reduce(
    (s, r) => s + r.days_granted,
    0
  );
  const original = contract.time_for_completion_days ?? 0;
  const days = original + granted;
  const date =
    contract.commencement_date && days
      ? addCalendarDays(contract.commencement_date, days)
      : null;
  return { originalDays: original, grantedDays: granted, currentDays: days, currentDate: date };
}

export function onSecurityRecorded(input: {
  contract: ProjectContract;
  security: ContractSecurity;
  orgId: string;
}) {
  upsertSecurity(input.security);
  if (!input.security.expires_at) return null;
  const deadline = ensureDeadline({
    contract: input.contract,
    projectId: input.security.project_id,
    orgId: input.orgId,
    sourceType: "contract_security",
    sourceId: input.security.id,
    ruleKey: "security.expiry",
    anchorDate: input.security.expires_at,
    anchorEventKey: "security_recorded",
  });
  if (deadline) generateTaskForDeadline(input.contract, deadline, "security_recorded");
  return deadline;
}
