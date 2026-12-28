"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { nextSequence } from "@/lib/persistence/state";
import { requireSession } from "@/modules/auth/actions";
import { ensureContractLibrary, CONTRACT_LIBRARY_IDS } from "@/modules/contracts/library";
import { markDeadlineMet, openDeadlinesForClaim } from "@/modules/contracts/deadlines";
import { onClaimAware, onNoticeIssued } from "@/modules/contracts/task-generator";
import {
  getCertificate,
  getClaim,
  getContract,
  getPrimaryContract,
  listCertificates,
  listClaims,
  listCompletionDates,
  listCompletionEvents,
  listDnps,
  listDisputes,
  listNotices,
  listProjectDeadlines,
  listSecurities,
  upsertClaim,
  upsertCertificate,
  upsertContract,
  upsertDispute,
  upsertDnp,
  upsertNotice,
  upsertParameter,
  upsertParty,
  type ContractClaim,
  type ContractOurSide,
  type ProjectContract,
} from "@/modules/contracts/store";
import {
  applyTakingOver,
  issueTakingOverCertificate,
  referDispute,
} from "@/modules/contracts/phase3";
import { todayIsoAst } from "@/modules/contracts/calendar";
import { getContractRoleByKey } from "@/modules/contracts/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { defaultViewKey } from "@/modules/contracts/vocabulary";
import {
  certifyCertificate,
  draftCertificateFromStatement,
  grantExtensionOfTime,
  onSecurityRecorded,
  onVariationInstructed,
  recordCertificatePaid,
} from "@/modules/contracts/money";
import { createChangeOrder, listChangeOrders } from "@/modules/field-control/store";
import {
  createPayApp,
  getPayApp,
  markPayAppCertified,
  markPayAppPaid,
  submitPayApp,
} from "@/modules/scale/store";
import { registerCsv } from "@/modules/contracts/export-registers";
import { commitBeforeReply } from "@/lib/persistence/request";

const ourSideSchema = z.enum(["contractor", "employer", "engineer"]);

export async function saveContractProfileAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  await requirePermission(session, "contracts.edit", { projectId });
  ensureContractLibrary();

  const parsed = z
    .object({
      edition_id: z.string().uuid(),
      our_side: ourSideSchema,
      reference: z.string().min(1).max(80),
      title: z.string().min(1).max(200),
      loa_date: z.string().optional(),
      commencement_date: z.string().optional(),
      time_for_completion_days: z.coerce.number().int().positive().optional(),
      contractors_rep_user_id: z.string().uuid().optional(),
      accepted_contract_amount: z.coerce.number().nonnegative().optional(),
      currency: z.string().max(8).optional(),
    })
    .safeParse({
      edition_id: String(formData.get("edition_id") ?? ""),
      our_side: String(formData.get("our_side") ?? ""),
      reference: String(formData.get("reference") ?? ""),
      title: String(formData.get("title") ?? ""),
      loa_date: String(formData.get("loa_date") ?? "") || undefined,
      commencement_date: String(formData.get("commencement_date") ?? "") || undefined,
      time_for_completion_days: formData.get("time_for_completion_days") || undefined,
      contractors_rep_user_id:
        String(formData.get("contractors_rep_user_id") ?? "") || undefined,
      accepted_contract_amount:
        formData.get("accepted_contract_amount") || undefined,
      currency: String(formData.get("currency") ?? "") || undefined,
    });

  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  const existing = getPrimaryContract(projectId);
  const row: ProjectContract = {
    id: existing?.id ?? randomUUID(),
    org_id: session.org_id,
    project_id: projectId,
    edition_id: parsed.data.edition_id,
    our_side: parsed.data.our_side as ContractOurSide,
    our_side_changed_at: existing?.our_side !== parsed.data.our_side ? new Date().toISOString() : existing?.our_side_changed_at ?? null,
    default_view_key: defaultViewKey(parsed.data.our_side),
    reference: parsed.data.reference,
    title: parsed.data.title,
    loa_date: parsed.data.loa_date ?? null,
    commencement_date: parsed.data.commencement_date ?? null,
    time_for_completion_days: parsed.data.time_for_completion_days ?? null,
    accepted_contract_amount:
      parsed.data.accepted_contract_amount ?? existing?.accepted_contract_amount ?? null,
    currency: parsed.data.currency ?? existing?.currency ?? "TTD",
    is_primary: true,
    status: "active",
    locked_at: null,
    locked_by: null,
  };
  upsertContract(row);

  if (parsed.data.contractors_rep_user_id) {
    const role = getContractRoleByKey("contractors_rep");
    if (role) {
      const user = listLocalUsers().find((u) => u.id === parsed.data.contractors_rep_user_id);
      upsertParty({
        id: randomUUID(),
        org_id: session.org_id,
        contract_id: row.id,
        role_id: role.id,
        user_id: parsed.data.contractors_rep_user_id,
        company_id: null,
        contact_id: null,
        is_our_side: true,
        landing_view_key: null,
        valid_from: new Date().toISOString().slice(0, 10),
        valid_to: null,
        delegated_from_id: null,
        authority_notes: user?.full_name ?? null,
      });
    }
  }

  revalidatePath(`/projects/${projectId}/contract`);
  revalidatePath(`/projects/${projectId}/claims`);
  revalidatePath(`/projects/${projectId}/payments`);
  revalidatePath(`/projects/${projectId}/dashboard`);
  revalidatePath(`/projects/${projectId}/budget`);
  await commitBeforeReply(session);
  return { ok: true as const, contractId: row.id };
}

export async function saveParameterOverrideAction(
  contractId: string,
  formData: FormData
) {
  const session = await requireSession();
  const contract = getContract(contractId);
  if (!contract) return { ok: false as const, error: "no_contract" };
  await requirePermission(session, "contracts.manage", { projectId: contract.project_id });

  const parsed = z
    .object({
      rule_key: z.string(),
      value_number: z.coerce.number().positive(),
      source: z.enum(["contract_data", "particular_conditions", "addendum"]),
      pc_reference: z.string().optional(),
    })
    .safeParse({
      rule_key: String(formData.get("rule_key") ?? ""),
      value_number: formData.get("value_number"),
      source: String(formData.get("source") ?? "particular_conditions"),
      pc_reference: String(formData.get("pc_reference") ?? "") || undefined,
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  upsertParameter({
    id: randomUUID(),
    org_id: session.org_id,
    contract_id: contractId,
    rule_key: parsed.data.rule_key,
    rule_id: null,
    section_id: null,
    value_number: parsed.data.value_number,
    value_text: null,
    unit: "calendar_days",
    source: parsed.data.source,
    pc_reference: parsed.data.pc_reference ?? null,
    effective_from: new Date().toISOString().slice(0, 10),
    confirmed_by: session.sub,
    confirmed_at: new Date().toISOString(),
    superseded_by_id: null,
  });

  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function recordClaimAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "claims.create", { projectId });

  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };

  const parsed = z
    .object({
      event_summary: z.string().min(3).max(500),
      aware_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      claimant: z.enum(["contractor", "employer"]),
      kind: z.enum(["time", "money", "both"]).default("both"),
    })
    .safeParse({
      event_summary: String(formData.get("event_summary") ?? ""),
      aware_date: String(formData.get("aware_date") ?? ""),
      claimant: String(formData.get("claimant") ?? "contractor"),
      kind: String(formData.get("kind") ?? "both"),
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  const n = nextSequence(`claim-${projectId}`, 1);
  const claim = {
    id: randomUUID(),
    org_id: session.org_id,
    contract_id: contract.id,
    project_id: projectId,
    number: `CLM-${String(n).padStart(3, "0")}`,
    claimant: parsed.data.claimant,
    kind: parsed.data.kind,
    event_summary: parsed.data.event_summary,
    aware_date: parsed.data.aware_date,
    notice_id: null,
    detailed_submitted_at: null,
    is_continuing: false,
    status: "open",
    claimed_amount_base: null,
    claimed_days: null,
    agreed_amount_base: null,
    agreed_days: null,
    cost_code_id: null,
    section_id: null,
  };
  upsertClaim(claim);
  onClaimAware(claim);

  revalidatePath(`/projects/${projectId}/claims`);
  revalidatePath(`/projects/${projectId}/tasks`);
  await commitBeforeReply(session);
  return { ok: true as const, claimId: claim.id };
}

const CLOSED_CLAIM = new Set(["agreed", "rejected", "withdrawn", "time_barred", "lapsed"]);

const optionalNumber = (v: FormDataEntryValue | null) => {
  const raw = String(v ?? "").trim();
  return raw === "" ? null : Number(raw);
};

const claimFigures = z.object({
  amount: z.number().nonnegative().finite().nullable(),
  days: z.number().int().nonnegative().max(10_000).nullable(),
});

/** What is being claimed: the money, the days and when the detail went in. */
export async function saveClaimValueAction(projectId: string, claimId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "claims.edit", { projectId });
  const claim = getClaim(claimId);
  if (!claim || claim.project_id !== projectId) return { ok: false as const, error: "Claim not found." };
  if (CLOSED_CLAIM.has(claim.status)) return { ok: false as const, error: "This claim is closed." };
  const figures = claimFigures.safeParse({
    amount: optionalNumber(formData.get("amount")),
    days: optionalNumber(formData.get("days")),
  });
  const submitted = String(formData.get("detailed_submitted_at") ?? "").trim();
  if (!figures.success || (submitted && !/^\d{4}-\d{2}-\d{2}$/.test(submitted)))
    return { ok: false as const, error: "Check the amount, the whole number of days and the date." };
  const next = {
    ...claim,
    claimed_amount_base: figures.data.amount,
    claimed_days: figures.data.days,
    detailed_submitted_at: submitted || null,
    status: submitted && (claim.status === "open" || claim.status === "notice_issued") ? "submitted" : claim.status,
  };
  upsertClaim(next);
  await logClaim(session, claim, next, "Claim value");
  return { ok: true as const };
}

/** Close a claim: agreed for an amount and days, rejected, or withdrawn. */
export async function settleClaimAction(projectId: string, claimId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "claims.manage", { projectId });
  const claim = getClaim(claimId);
  if (!claim || claim.project_id !== projectId) return { ok: false as const, error: "Claim not found." };
  if (CLOSED_CLAIM.has(claim.status)) return { ok: false as const, error: "This claim is already closed." };
  const outcome = String(formData.get("outcome") ?? "");
  if (outcome !== "agreed" && outcome !== "rejected" && outcome !== "withdrawn")
    return { ok: false as const, error: "Choose how the claim ended." };
  const figures = claimFigures.safeParse({
    amount: outcome === "agreed" ? optionalNumber(formData.get("amount")) : null,
    days: outcome === "agreed" ? optionalNumber(formData.get("days")) : null,
  });
  if (!figures.success) return { ok: false as const, error: "Check the amount and the whole number of days." };
  if (outcome === "agreed" && figures.data.amount == null && figures.data.days == null)
    return { ok: false as const, error: "Enter the agreed amount, the agreed days, or both." };
  const next = {
    ...claim,
    status: outcome,
    agreed_amount_base: figures.data.amount,
    agreed_days: figures.data.days,
  };
  upsertClaim(next);
  for (const d of openDeadlinesForClaim(claim.contract_id, claim.id)) markDeadlineMet(d.id);
  await logClaim(session, claim, next, "Claim closed");
  return { ok: true as const };
}

async function logClaim(
  session: Awaited<ReturnType<typeof requireSession>>,
  before: ContractClaim,
  after: ContractClaim,
  what: string
) {
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "contract_claim",
    entity_id: after.id,
    entity_label: `${what}: ${after.number}`,
    project_id: after.project_id,
    before_data: { ...before },
    after_data: { ...after },
  });
  revalidatePath(`/projects/${after.project_id}/claims`);
  revalidatePath(`/projects/${after.project_id}/claims/${after.id}`);
  await flushPersistence(null);
}

export async function recordNoticeIssuedAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  await requirePermission(session, "notices.create", { projectId });

  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };

  const parsed = z
    .object({
      claim_id: z.string().uuid(),
      subject: z.string().min(1),
      issued_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .safeParse({
      claim_id: String(formData.get("claim_id") ?? ""),
      subject: String(formData.get("subject") ?? ""),
      issued_at: String(formData.get("issued_at") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  const n = nextSequence(`notice-${projectId}`, 1);
  const noticeId = randomUUID();
  upsertNotice({
    id: noticeId,
    org_id: session.org_id,
    contract_id: contract.id,
    project_id: projectId,
    number: `NTC-${String(n).padStart(3, "0")}`,
    direction: "issued",
    from_role_key: contract.our_side === "employer" ? "employer" : "contractors_rep",
    to_role_key: contract.our_side === "employer" ? "contractor" : "engineer",
    notice_type: "notice_of_claim",
    clause_ref_id: null,
    subject: parsed.data.subject,
    issued_at: parsed.data.issued_at,
    received_at: null,
    method: "recorded",
    document_id: null,
    response_due_at: null,
    responded_at: null,
    claim_id: parsed.data.claim_id,
    status: "issued",
  });

  const claim = getClaim(parsed.data.claim_id);
  if (claim) {
    upsertClaim({ ...claim, notice_id: noticeId, status: "notice_issued" });
    onNoticeIssued({
      contractId: contract.id,
      claimId: claim.id,
      projectId,
      orgId: session.org_id,
      issuedDate: parsed.data.issued_at,
    });
    for (const d of openDeadlinesForClaim(contract.id, claim.id)) {
      if (d.rule_key.startsWith("claim.notice") && d.status === "open") {
        markDeadlineMet(d.id);
      }
    }
  }

  revalidatePath(`/projects/${projectId}/claims`);
  revalidatePath(`/projects/${projectId}/tasks`);
  await commitBeforeReply(session);
  return { ok: true as const };
}

function revalidateContract(projectId: string) {
  revalidatePath(`/projects/${projectId}/contract`);
  revalidatePath(`/projects/${projectId}/claims`);
  revalidatePath(`/projects/${projectId}/payments`);
  revalidatePath(`/projects/${projectId}/taking-over`);
  revalidatePath(`/projects/${projectId}/disputes`);
  revalidatePath(`/projects/${projectId}/tasks`);
  revalidatePath(`/projects/${projectId}/dashboard`);
  revalidatePath(`/projects/${projectId}/budget`);
  revalidatePath(`/projects/${projectId}/schedule`);
  revalidatePath(`/projects/${projectId}/control`);
  revalidatePath(`/projects/${projectId}/reports`);
}

export async function submitStatementAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "certificates.create", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };

  const parsed = z
    .object({
      period: z.string().min(1).max(40),
      period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      amount_base: z.coerce.number().nonnegative(),
      retention_pct: z.coerce.number().min(0).max(100).default(10),
      statement_kind: z.enum(["interim", "advance", "completion", "final"]).default("interim"),
      submitted_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .safeParse({
      period: String(formData.get("period") ?? ""),
      period_end: String(formData.get("period_end") ?? ""),
      amount_base: formData.get("amount_base"),
      retention_pct: formData.get("retention_pct") || 10,
      statement_kind: String(formData.get("statement_kind") ?? "interim"),
      submitted_at: String(formData.get("submitted_at") ?? todayIsoAst()),
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  const statement = createPayApp({
    org_id: session.org_id,
    project_id: projectId,
    period: parsed.data.period,
    amount_base: parsed.data.amount_base,
    retention_pct: parsed.data.retention_pct / 100,
    contract_id: contract.id,
    statement_kind: parsed.data.statement_kind,
    period_end: parsed.data.period_end,
    currency: contract.currency ?? "TTD",
  });
  submitPayApp(statement.id, parsed.data.submitted_at);
  const cert = draftCertificateFromStatement({
    contract,
    statement: getPayApp(statement.id) ?? statement,
    orgId: session.org_id,
    kind: parsed.data.statement_kind === "advance" ? "advance" : "interim",
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, statementId: statement.id, certificateId: cert.id };
}

export async function certifyIpcAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "certificates.approve", { projectId });
  const parsed = z
    .object({
      certificate_id: z.string().uuid(),
      certified_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      amount_certified_base: z.coerce.number().nonnegative(),
      retention_base: z.coerce.number().nonnegative(),
      advance_recovery_base: z.coerce.number().nonnegative().default(0),
      delay_damages_base: z.coerce.number().nonnegative().default(0),
    })
    .safeParse({
      certificate_id: String(formData.get("certificate_id") ?? ""),
      certified_at: String(formData.get("certified_at") ?? todayIsoAst()),
      amount_certified_base: formData.get("amount_certified_base"),
      retention_base: formData.get("retention_base"),
      advance_recovery_base: formData.get("advance_recovery_base") || 0,
      delay_damages_base: formData.get("delay_damages_base") || 0,
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };
  const cert = getCertificate(parsed.data.certificate_id);
  if (!cert || cert.project_id !== projectId) return { ok: false as const, error: "not_found" };

  const updated = upsertCertificate({
    ...cert,
    amount_certified_base: parsed.data.amount_certified_base,
    retention_base: parsed.data.retention_base,
    advance_recovery_base: parsed.data.advance_recovery_base,
    delay_damages_base: parsed.data.delay_damages_base,
    lines: [
      {
        line_type: "measured_work",
        description: "Certified amount",
        amount_base: parsed.data.amount_certified_base,
      },
      {
        line_type: "retention",
        description: "Retention withheld",
        amount_base: -parsed.data.retention_base,
      },
      {
        line_type: "advance_recovery",
        description: "Advance recovery",
        amount_base: -parsed.data.advance_recovery_base,
      },
      {
        line_type: "delay_damages",
        description: "Delay damages deduction",
        amount_base: -parsed.data.delay_damages_base,
      },
    ],
  });
  certifyCertificate(updated, parsed.data.certified_at);
  if (cert.statement_id) markPayAppCertified(cert.statement_id);
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function recordPaymentReceivedAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "certificates.edit", { projectId });
  const parsed = z
    .object({
      certificate_id: z.string().uuid(),
      paid_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      paid_amount_base: z.coerce.number().nonnegative(),
    })
    .safeParse({
      certificate_id: String(formData.get("certificate_id") ?? ""),
      paid_at: String(formData.get("paid_at") ?? todayIsoAst()),
      paid_amount_base: formData.get("paid_amount_base"),
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };
  const cert = getCertificate(parsed.data.certificate_id);
  if (!cert || cert.project_id !== projectId) return { ok: false as const, error: "not_found" };
  recordCertificatePaid(cert, parsed.data.paid_at, parsed.data.paid_amount_base);
  if (cert.statement_id) markPayAppPaid(cert.statement_id);
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function recordVariationAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "change_orders.create", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };

  const parsed = z
    .object({
      title: z.string().min(1).max(200),
      amount_base: z.coerce.number(),
      schedule_impact_days: z.coerce.number().int().default(0),
      variation_kind: z
        .enum(["instruction", "contractor_proposal", "value_engineering", "provisional_sum", "daywork"])
        .default("instruction"),
      instructed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      amount_base: formData.get("amount_base"),
      schedule_impact_days: formData.get("schedule_impact_days") || 0,
      variation_kind: String(formData.get("variation_kind") ?? "instruction"),
      instructed_at: String(formData.get("instructed_at") ?? todayIsoAst()),
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  const role =
    contract.our_side === "engineer"
      ? "engineer"
      : contract.our_side === "employer"
        ? "employer"
        : "contractors_rep";
  const row = createChangeOrder({
    org_id: session.org_id,
    project_id: projectId,
    title: parsed.data.title,
    amount_base: parsed.data.amount_base,
    schedule_impact_days: parsed.data.schedule_impact_days,
    contract_id: contract.id,
    variation_kind: parsed.data.variation_kind,
    instructed_at: parsed.data.instructed_at,
    instructed_by_role_key: role,
  });
  onVariationInstructed({
    contract,
    variation: row,
    orgId: session.org_id,
    instructedAt: parsed.data.instructed_at,
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, variationId: row.id };
}

export async function grantEotAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "contracts.edit", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };

  const parsed = z
    .object({
      days_granted: z.coerce.number().int().positive(),
      approved_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      notes: z.string().max(400).optional(),
    })
    .safeParse({
      days_granted: formData.get("days_granted"),
      approved_at: String(formData.get("approved_at") ?? todayIsoAst()),
      notes: String(formData.get("notes") ?? "") || undefined,
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  grantExtensionOfTime({
    contract,
    orgId: session.org_id,
    daysGranted: parsed.data.days_granted,
    approvedAt: parsed.data.approved_at,
    notes: parsed.data.notes ?? null,
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function recordSecurityAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "contracts.create", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };

  const parsed = z
    .object({
      kind: z.enum([
        "performance",
        "advance_payment",
        "retention",
        "parent_guarantee",
        "insurance",
      ]),
      issuer_name: z.string().min(1).max(120),
      amount: z.coerce.number().positive(),
      issued_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .safeParse({
      kind: String(formData.get("kind") ?? "performance"),
      issuer_name: String(formData.get("issuer_name") ?? ""),
      amount: formData.get("amount"),
      issued_at: String(formData.get("issued_at") ?? todayIsoAst()),
      expires_at: String(formData.get("expires_at") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "invalid_input" };

  const { randomUUID } = await import("node:crypto");
  onSecurityRecorded({
    contract,
    orgId: session.org_id,
    security: {
      id: randomUUID(),
      org_id: session.org_id,
      contract_id: contract.id,
      project_id: projectId,
      kind: parsed.data.kind,
      issuer_company_id: null,
      issuer_name: parsed.data.issuer_name,
      amount: parsed.data.amount,
      currency: contract.currency ?? "TTD",
      issued_at: parsed.data.issued_at,
      required_by: null,
      expires_at: parsed.data.expires_at,
      released_at: null,
      document_id: null,
      status: "active",
    },
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function contractRegistersCsvAction(
  projectId: string,
  kind: "claims" | "notices" | "variations" | "certificates" | "securities" | "eot"
) {
  const session = await requireSession();
  await requirePermission(session, "contracts.export", { projectId });
  const contract = getPrimaryContract(projectId);
  return registerCsv(kind, {
    claims: listClaims(projectId),
    notices: listNotices(projectId),
    variations: listChangeOrders(projectId),
    certificates: listCertificates(projectId),
    securities: listSecurities(projectId),
    eot: contract ? listCompletionDates(contract.id) : [],
    deadlines: listProjectDeadlines(projectId),
  });
}

export async function applyTakingOverAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "contracts.create", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };
  const appliedAt = String(formData.get("applied_at") ?? todayIsoAst());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(appliedAt)) {
    return { ok: false as const, error: "invalid_input" };
  }
  applyTakingOver({
    contract,
    orgId: session.org_id,
    appliedAt,
    notes: String(formData.get("notes") ?? "") || null,
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function issueTocAction(projectId: string, eventId: string) {
  const session = await requireSession();
  await requirePermission(session, "contracts.edit", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };
  const event = listCompletionEvents(projectId, contract.id).find((e) => e.id === eventId);
  if (!event) return { ok: false as const, error: "not_found" };
  issueTakingOverCertificate({
    contract,
    orgId: session.org_id,
    event,
    issuedAt: todayIsoAst(),
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function issuePerformanceCertAction(projectId: string, dnpId: string) {
  const session = await requireSession();
  await requirePermission(session, "contracts.edit", { projectId });
  const row = listDnps(projectId).find((d) => d.id === dnpId);
  if (!row) return { ok: false as const, error: "not_found" };
  upsertDnp({
    ...row,
    performance_cert_issued_at: todayIsoAst(),
    status: "certified",
  });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function referDisputeAction(projectId: string, formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "disputes.create", { projectId });
  const contract = getPrimaryContract(projectId);
  if (!contract) return { ok: false as const, error: "no_contract" };
  const subject = String(formData.get("subject") ?? "").trim();
  const referredAt = String(formData.get("referred_at") ?? todayIsoAst());
  if (!subject || !/^\d{4}-\d{2}-\d{2}$/.test(referredAt)) {
    return { ok: false as const, error: "invalid_input" };
  }
  referDispute({ contract, orgId: session.org_id, subject, referredAt });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function recordDisputeDecisionAction(projectId: string, disputeId: string) {
  const session = await requireSession();
  await requirePermission(session, "disputes.edit", { projectId });
  const row = listDisputes(projectId).find((d) => d.id === disputeId);
  if (!row) return { ok: false as const, error: "not_found" };
  upsertDispute({ ...row, decided_at: todayIsoAst(), status: "decided" });
  revalidateContract(projectId);
  await commitBeforeReply(session);
  return { ok: true as const };
}