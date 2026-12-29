"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";

import { formatDate } from "@/lib/format";
import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { queueEmail } from "@/lib/email/send";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import {
  filterVisibleByProjectId,
  filterVisibleProjects,
  isProjectVisibleTo,
} from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { flushPersistence, preparePgRequest } from "@/lib/persistence/sync";
import { getCostCode, listCostCodes } from "@/modules/budget/store";
import { getProject, listProjects } from "@/modules/projects/store";
import { projectForSession } from "@/modules/projects/resolve";
import { getTask, listTasks } from "@/modules/tasks/store";
import { parseLines, type LineInput } from "@/modules/procurement/line-input";
import {
  notifyDeliveryLate,
  notifyPoDecided,
  notifyPoSubmitted,
  notifyPrDecided,
  notifyPrSubmitted,
} from "@/modules/procurement/notify";
import { orgDisplayName } from "@/lib/org/settings-store";
import { companyDisplayName, getCompany } from "@/modules/directory/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import {
  convertPRToPO,
  createPO,
  createPR,
  decideApproval,
  deletePO,
  deletePR,
  ensureProcurementDemoSeed,
  decidePR,
  prTotal,
  getDefaultFx,
  getPO,
  getPRWithItems,
  listApprovals,
  listApprovalRules,
  listDeliveries,
  listPOs,
  listPRs,
  markDeliveryLate,
  receiveDelivery,
  renderPoPdfHtml,
  sendPO,
  submitPOForApproval,
  submitPR,
  updatePO,
  updatePR,
} from "@/modules/procurement/store";
import {
  poDeleteBlockReason,
  poUpdateBlockReason,
} from "@/modules/procurement/po-guards";
import {
  prDeleteBlockReason,
  prUpdateBlockReason,
} from "@/modules/procurement/pr-guards";
import {
  conflictResult,
  expectedStampFromForm,
  isStaleStamp,
} from "@/lib/live/conflict";
import { revalidatePath } from "next/cache";

function boot() {
  ensureDemoSeed();
  ensureProcurementDemoSeed();
}

async function reloadSoT() {
  await preparePgRequest(null, { forceReload: true });
}

const LINES_ERROR = "Give every line a description, a quantity, a price and a cost code.";

const prItem = (l: LineInput) => ({
  id: randomUUID(),
  description: l.description,
  qty: l.qty,
  unit: l.unit,
  cost_code_id: l.cost_code_id,
  est_unit_price_base: l.price,
});

const poLine = (l: LineInput) => ({
  description: l.description,
  qty: l.qty,
  unit_price: l.price,
  cost_code_id: l.cost_code_id,
});

export async function listPRsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  await reloadSoT();
  return filterVisibleByProjectId(session, listPRs());
}

export async function createPRAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "procurement.create");
  boot();
  await reloadSoT();
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const title = String(formData.get("title") ?? "").trim();
  const lines = parseLines(formData.get("lines"));
  if (!title || !lines) return { ok: false as const, error: LINES_ERROR };
  if (lines.some((l) => !getCostCode(l.cost_code_id)))
    return { ok: false as const, error: "Choose a valid cost code." };
  const pr = createPR({
    org_id: session.org_id,
    project_id: project.id,
    title,
    requested_by: session.sub,
    items: lines.map(prItem),
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "purchase_request",
    entity_id: pr.id,
    entity_label: pr.title,
    project_id: pr.project_id,
  });
  await flushPersistence(null);
  return { ok: true as const, pr };
}

export async function submitPRAction(id: string) {
  const session = await requireSession();
  boot();
  // Fresh rows first: the permission and status checks read them.
  await reloadSoT();
  await requirePermission(session, "procurement.create", { projectId: getPRWithItems(id)?.project_id });
  const current = getPRWithItems(id);
  if (!current) return { ok: false as const, error: "Purchase request not found." };
  if (current.status !== "draft" && current.status !== "rejected") {
    return { ok: false as const, error: "This request has already been submitted." };
  }
  const pr = submitPR(id)!;
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "pr.submitted",
    entity_type: "purchase_request",
    entity_id: pr.id,
    project_id: pr.project_id,
  });
  await notifyPrSubmitted(getPRWithItems(id)!);
  await flushPersistence(null);
  return { ok: true as const, pr };
}

export async function decidePRAction(id: string, decision: "approved" | "rejected") {
  const session = await requireSession();
  boot();
  await reloadSoT();
  const current = getPRWithItems(id);
  if (!current) return { ok: false as const, error: "Purchase request not found." };
  if (
    !hasPermission(session, "procurement.approve", {
      projectId: current.project_id,
      amount: prTotal(current),
    })
  ) {
    return {
      ok: false as const,
      error: "This is above your approval limit, or you don't approve on this project.",
    };
  }
  const pr = decidePR(id, decision);
  if (!pr) return { ok: false as const, error: "This request is not waiting for a decision." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: decision === "approved" ? "approve" : "reject",
    entity_type: "purchase_request",
    entity_id: pr.id,
    entity_label: pr.title,
    project_id: pr.project_id,
  });
  await notifyPrDecided(pr, decision, session.sub);
  revalidatePR(pr.project_id);
  await flushPersistence(null);
  return { ok: true as const, pr };
}

function revalidatePR(projectId: string) {
  revalidatePath("/procurement/requests");
  revalidatePath("/procurement");
  revalidatePath("/my-work");
  revalidatePath(`/projects/${projectId}/procurement`);
}

function revalidatePO(projectId: string, poId?: string) {
  revalidatePath("/procurement/orders");
  revalidatePath("/procurement");
  revalidatePath("/my-work");
  revalidatePath(`/projects/${projectId}/procurement`);
  if (poId) revalidatePath(`/procurement/orders/${poId}`);
}

function deliveryProject(deliveryId: string) {
  return listDeliveries().find((d) => d.id === deliveryId)?.project_id;
}

async function requirePrMutate(
  session: Awaited<ReturnType<typeof requireSession>>,
  projectId?: string
) {
  try {
    await requirePermission(session, "procurement.delete", { projectId });
  } catch {
    await requirePermission(session, "procurement.create", { projectId });
  }
}

export async function updatePRAction(formData: FormData) {
  const session = await requireSession();
  boot();
  await reloadSoT();
  const projectId = getPRWithItems(String(formData.get("id") ?? ""))?.project_id;
  try {
    await requirePermission(session, "procurement.edit", { projectId });
  } catch {
    await requirePermission(session, "procurement.create", { projectId });
  }
  const id = String(formData.get("id") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const lines = parseLines(formData.get("lines"));
  if (!title || !lines) return { ok: false as const, error: LINES_ERROR };
  if (lines.some((l) => !getCostCode(l.cost_code_id)))
    return { ok: false as const, error: "Choose a valid cost code." };
  const existing = getPRWithItems(id);
  if (!existing) return { ok: false as const, error: "Purchase request not found." };
  if (isStaleStamp(existing.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ pr: existing });
  }
  const blocked = prUpdateBlockReason(existing.id);
  if (blocked) return { ok: false as const, error: blocked };
  const pr = updatePR(existing.id, { title, items: lines.map(prItem) });
  if (!pr) return { ok: false as const, error: "Purchase request not found." };
  // What was approved has changed, so it needs approving again.
  const askAgain = pr.status === "approved";
  if (askAgain) {
    submitPR(pr.id);
    await notifyPrSubmitted(pr);
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "purchase_request",
    entity_id: pr.id,
    entity_label: pr.title,
    project_id: pr.project_id,
    changed_fields: ["title", "items"],
  });
  revalidatePR(pr.project_id);
  await flushPersistence(null);
  return { ok: true as const, pr };
}

export async function deletePRAction(id: string) {
  const session = await requireSession();
  boot();
  await reloadSoT();
  try {
    await requirePrMutate(session, getPRWithItems(id)?.project_id);
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to delete purchase requests.",
    };
  }
  const existing = getPRWithItems(id);
  if (!existing) return { ok: false as const, error: "Purchase request not found." };
  const blocked = prDeleteBlockReason(id);
  if (blocked) return { ok: false as const, error: blocked };
  const deleted = deletePR(id);
  if (!deleted) return { ok: false as const, error: "Purchase request not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "purchase_request",
    entity_id: deleted.id,
    entity_label: deleted.title,
    project_id: deleted.project_id,
    before_data: { title: deleted.title, status: deleted.status },
  });
  revalidatePR(deleted.project_id);
  await flushPersistence(null);
  return { ok: true as const, id: deleted.id };
}

export async function convertPRAction(
  prId: string,
  input: { supplier_id: string; expected_delivery?: string | null }
) {
  const session = await requireSession();
  boot();
  // Fresh rows first: the permission and status checks read them.
  await reloadSoT();
  await requirePermission(session, "procurement.create", { projectId: getPRWithItems(prId)?.project_id });
  const pr = getPRWithItems(prId);
  if (!pr) return { ok: false as const, error: "Purchase request not found." };
  const blocked = prDeleteBlockReason(prId);
  if (blocked)
    return { ok: false as const, error: blocked };
  if (pr.status !== "approved")
    return { ok: false as const, error: "This request must be approved before it becomes an order." };
  const supplier = listSuppliers().find((s) => s.id === input.supplier_id);
  if (!supplier) return { ok: false as const, error: "Choose a supplier." };
  const po = convertPRToPO({
    pr_id: pr.id,
    supplier_id: supplier.id,
    currency: "TTD",
    fx_rate: 1,
    expected_delivery: input.expected_delivery || null,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "purchase_order",
    entity_id: po.id,
    entity_label: po.number,
    project_id: po.project_id,
    after_data: { from_pr: pr.id },
  });
  revalidatePR(pr.project_id);
  revalidatePath("/procurement/orders");
  await flushPersistence(null);
  return { ok: true as const, po, pr: getPRWithItems(pr.id) };
}

export async function listPOsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  await reloadSoT();
  return filterVisibleByProjectId(session, listPOs()).map((po) => ({
    ...po,
    supplier: listSuppliers().find((s) => s.id === po.supplier_id) ?? null,
    supplier_name: companyDisplayName(po.supplier_id),
  }));
}

export async function createPOAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "procurement.create");
  boot();
  await reloadSoT();
  const parsed = z
    .object({
      supplier_id: z.string().min(1),
      currency: z.enum(["TTD", "USD"]),
      fx_rate: z.coerce.number().positive().max(1000),
      task_id: z.string().optional(),
      expected_delivery: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
    })
    .safeParse({
      supplier_id: String(formData.get("supplier_id") ?? ""),
      currency: String(formData.get("currency") ?? "TTD"),
      fx_rate: formData.get("fx_rate") || 1,
      task_id: String(formData.get("task_id") ?? ""),
      expected_delivery: String(formData.get("expected_delivery") ?? ""),
    });
  const lines = parseLines(formData.get("lines"));
  if (!lines) return { ok: false as const, error: LINES_ERROR };
  if (!parsed.success)
    return { ok: false as const, error: "Choose a supplier, and check the exchange rate and date." };
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  if (lines.some((l) => !getCostCode(l.cost_code_id)))
    return { ok: false as const, error: "Choose a valid cost code." };
  const linkedTask = parsed.data.task_id ? getTask(parsed.data.task_id) : null;
  if (parsed.data.task_id && linkedTask?.project_id !== project.id)
    return { ok: false as const, error: "Linked task belongs to another project." };
  if (!listSuppliers().some((s) => s.id === parsed.data.supplier_id))
    return { ok: false as const, error: "Choose a supplier." };
  const fx = parsed.data.currency === "TTD" ? 1 : parsed.data.fx_rate;
  const po = createPO({
    org_id: session.org_id,
    project_id: project.id,
    supplier_id: parsed.data.supplier_id,
    currency: parsed.data.currency,
    fx_rate: fx,
    lines: lines.map(poLine),
    task_ids: parsed.data.task_id ? [parsed.data.task_id] : [],
    expected_delivery: parsed.data.expected_delivery || null,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "purchase_order",
    entity_id: po.id,
    entity_label: po.number,
    project_id: po.project_id,
    after_data: { total_base: po.total_base, currency: po.currency },
  });
  revalidatePO(po.project_id, po.id);
  await flushPersistence(null);
  return { ok: true as const, po };
}

async function requirePoMutate(
  session: Awaited<ReturnType<typeof requireSession>>,
  projectId?: string
) {
  try {
    await requirePermission(session, "procurement.delete", { projectId });
  } catch {
    await requirePermission(session, "procurement.create", { projectId });
  }
}

export async function updatePOAction(formData: FormData) {
  const session = await requireSession();
  boot();
  await reloadSoT();
  const projectId = getPO(String(formData.get("id") ?? ""))?.project_id;
  try {
    await requirePermission(session, "procurement.edit", { projectId });
  } catch {
    await requirePermission(session, "procurement.create", { projectId });
  }
  const parsed = z
    .object({
      id: z.string().min(1),
      supplier_id: z.string().min(1),
      task_id: z.string().optional(),
      expected_delivery: z.string().optional(),
    })
    .safeParse({
      id: String(formData.get("id") ?? ""),
      supplier_id: String(formData.get("supplier_id") ?? ""),
      task_id: String(formData.get("task_id") ?? ""),
      expected_delivery: String(formData.get("expected_delivery") ?? ""),
    });
  const lines = parseLines(formData.get("lines"));
  if (!parsed.success || !lines) return { ok: false as const, error: LINES_ERROR };
  if (lines.some((l) => !getCostCode(l.cost_code_id)))
    return { ok: false as const, error: "Choose a valid cost code." };
  const existing = getPO(parsed.data.id);
  if (!existing) return { ok: false as const, error: "Purchase order not found." };
  if (isStaleStamp(existing.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ po: existing });
  }
  const blocked = poUpdateBlockReason(existing.id);
  if (blocked) return { ok: false as const, error: blocked };
  const linkedTask = parsed.data.task_id ? getTask(parsed.data.task_id) : null;
  if (parsed.data.task_id && linkedTask?.project_id !== existing.project_id)
    return { ok: false as const, error: "Linked task belongs to another project." };
  const po = updatePO(existing.id, {
    supplier_id: parsed.data.supplier_id,
    expected_delivery: parsed.data.expected_delivery || null,
    lines: lines.map(poLine),
    // The form edits the first linked task; any others stay linked.
    task_ids: [
      ...(parsed.data.task_id ? [parsed.data.task_id] : []),
      ...existing.task_ids.slice(1),
    ],
  });
  if (!po) return { ok: false as const, error: "Purchase order not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "purchase_order",
    entity_id: po.id,
    entity_label: po.number,
    project_id: po.project_id,
    changed_fields: ["supplier_id", "lines", "expected_delivery", "task_ids"],
  });
  revalidatePO(po.project_id, po.id);
  await flushPersistence(null);
  return { ok: true as const, po };
}

export async function deletePOAction(id: string) {
  const session = await requireSession();
  boot();
  await reloadSoT();
  try {
    await requirePoMutate(session, getPO(id)?.project_id);
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to delete purchase orders.",
    };
  }
  const existing = getPO(id);
  if (!existing) return { ok: false as const, error: "Purchase order not found." };
  const blocked = poDeleteBlockReason(id);
  if (blocked) return { ok: false as const, error: blocked };
  const deleted = deletePO(id);
  if (!deleted) return { ok: false as const, error: "Purchase order not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "purchase_order",
    entity_id: deleted.id,
    entity_label: deleted.number,
    project_id: deleted.project_id,
    before_data: { number: deleted.number, status: deleted.status },
  });
  revalidatePO(deleted.project_id, deleted.id);
  await flushPersistence(null);
  return { ok: true as const, id: deleted.id };
}

export async function submitPOAction(poId: string) {
  const session = await requireSession();
  boot();
  // Fresh rows first: the permission and status checks read them.
  await reloadSoT();
  await requirePermission(session, "procurement.create", { projectId: getPO(poId)?.project_id });
  const current = getPO(poId);
  if (!current) return { ok: false as const, error: "not_found" };
  if (current.status !== "draft" && current.status !== "rejected") {
    return { ok: false as const, error: `${current.number} has already been submitted.` };
  }
  const result = submitPOForApproval(poId, session.sub);
  if (!result) return { ok: false as const, error: "not_found" };
  const { addInRecordAlert } = await import("@/modules/announcements/store");
  addInRecordAlert({
    org_id: session.org_id,
    entity_type: "purchase_order",
    entity_id: poId,
    message: `Pending ${result.approval.assignee_role} approval · due ${formatDate(result.approval.due_at, { withTime: true })}`,
    severity: "warning",
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "po.submitted_for_approval",
    entity_type: "purchase_order",
    entity_id: poId,
    project_id: result.po.project_id,
    payload: { amount_base: result.po.total_base },
  });
  const told = await notifyPoSubmitted(result.po);
  revalidatePO(result.po.project_id, poId);
  await flushPersistence(null);
  return { ok: true as const, ...result, told };
}

export async function getPOPdfAction(poId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.view", { projectId: getPO(poId)?.project_id });
  const po = getPO(poId);
  if (!po) return null;
  return { html: renderPoPdfHtml(po, orgDisplayName(session.org_id)), number: po.number };
}

export async function listApprovalsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.approve");
  boot();
  return {
    approvals: listApprovals().flatMap((a) => {
      const po = getPO(a.entity_id);
      if (!po || !isProjectVisibleTo(session, po.project_id)) return [];
      const allowed = hasPermission(session, "procurement.approve", {
        amount: a.amount_base,
        projectId: po.project_id,
      });
      return [
        {
          ...a,
          po_number: po.number,
          project_name: getProject(po.project_id)?.name ?? "",
          supplier_name: companyDisplayName(po.supplier_id) ?? "Supplier",
          can_decide: allowed,
        },
      ];
    }),
    rules: listApprovalRules(),
  };
}

export async function decideApprovalAction(
  approvalId: string,
  decision: "approved" | "rejected",
  comment?: string
) {
  const session = await requireSession();
  boot();
  await reloadSoT();
  const approval = listApprovals().find((a) => a.id === approvalId);
  if (!approval) return { ok: false as const, error: "not_found" };
  try {
    await requirePermission(session, "procurement.approve", {
      amount: approval.amount_base,
      projectId: getPO(approval.entity_id)?.project_id,
    });
  } catch {
    return {
      ok: false as const,
      error: "This is above your approval limit, or you don't approve on this project.",
    };
  }
  if (approval.status !== "pending" && approval.status !== "escalated") {
    return { ok: false as const, error: `Already ${approval.status}.` };
  }
  const result = decideApproval({
    approvalId,
    decision,
    actor_id: session.sub,
    comment: comment?.trim().slice(0, 500) || undefined,
  });
  if (!result) return { ok: false as const, error: "not_found" };
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: decision === "approved" ? "po.approved" : "po.rejected",
    entity_type: "purchase_order",
    entity_id: result.po?.id ?? approvalId,
    project_id: result.po?.project_id,
  });
  if (result.po) await notifyPoDecided(result.po, decision, session.sub, comment);
  revalidatePO(result.po?.project_id ?? "", result.po?.id);
  await flushPersistence(null);
  return { ok: true as const, ...result };
}

export async function sendPOAction(
  poId: string,
  input: { expected_delivery?: string | null; email?: boolean } = {}
) {
  const session = await requireSession();
  boot();
  // Fresh rows first: the permission and status checks read them.
  await reloadSoT();
  await requirePermission(session, "procurement.edit", { projectId: getPO(poId)?.project_id });
  const current = getPO(poId);
  if (!current || current.status !== "approved")
    return { ok: false as const, error: "Only an approved order can be sent." };
  const date = input.expected_delivery || current.expected_delivery;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return { ok: false as const, error: "Enter the expected delivery date first." };
  const to = getCompany(current.supplier_id)?.email?.trim();
  if (input.email && !to)
    return { ok: false as const, error: "This supplier has no email address in the directory." };
  const po = sendPO(poId, date)!;
  if (input.email && to) {
    const from = orgDisplayName(session.org_id);
    await queueEmail({
      org_id: session.org_id,
      to_email: to,
      to_name: companyDisplayName(po.supplier_id) ?? to,
      subject: `Purchase order ${po.number} from ${from}`,
      html: renderPoPdfHtml(po, from),
      template_key: "po_to_supplier",
    });
  }
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "po.sent",
    entity_type: "purchase_order",
    entity_id: po.id,
    project_id: po.project_id,
  });
  revalidatePO(po.project_id, po.id);
  await flushPersistence(null);
  return { ok: true as const, po, emailed: input.email ? (to ?? null) : null };
}

export async function listDeliveriesAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  return filterVisibleByProjectId(session, listDeliveries()).map((d) => {
    const po = getPO(d.po_id);
    return {
      id: d.id,
      po_id: d.po_id,
      po_number: po?.number ?? "Order",
      supplier_name: (po && companyDisplayName(po.supplier_id)) ?? "Supplier",
      project_name: getProject(d.project_id)?.name ?? "",
      status: d.status,
      expected_date: d.expected_date,
      received_date: d.received_date,
      notes: d.notes,
      task_count: d.task_ids.length,
      can_edit: hasPermission(session, "procurement.edit", { projectId: d.project_id }),
    };
  });
}

export async function markLateAction(deliveryId: string) {
  const session = await requireSession();
  boot();
  // Fresh rows first: the permission and status checks read them.
  await reloadSoT();
  await requirePermission(session, "procurement.edit", { projectId: deliveryProject(deliveryId) });
  const current = listDeliveries().find((d) => d.id === deliveryId);
  if (current?.status !== "scheduled")
    return { ok: false as const, error: "Only a scheduled delivery can be marked late." };
  const delivery = markDeliveryLate(deliveryId)!;

  await notifyDeliveryLate(delivery);
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "delivery.late",
    entity_type: "delivery",
    entity_id: delivery.id,
    project_id: delivery.project_id,
  });
  revalidatePO(delivery.project_id, delivery.po_id);
  await flushPersistence(null);
  return { ok: true as const, delivery };
}

export async function receiveDeliveryAction(
  deliveryId: string,
  input: { received_date?: string; rest_expected?: string | null; notes?: string } = {}
) {
  const session = await requireSession();
  boot();
  // Fresh rows first: the permission and status checks read them.
  await reloadSoT();
  await requirePermission(session, "procurement.edit", { projectId: deliveryProject(deliveryId) });
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (input.received_date && !day.test(input.received_date))
    return { ok: false as const, error: "Enter the date it arrived." };
  if (input.rest_expected && !day.test(input.rest_expected))
    return { ok: false as const, error: "Enter the date the rest is expected." };
  const delivery = receiveDelivery(deliveryId, {
    ...input,
    notes: input.notes?.trim().slice(0, 1000),
  });
  if (!delivery) return { ok: false as const, error: "This delivery has already been recorded." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "delivery",
    entity_id: delivery.id,
    entity_label: getPO(delivery.po_id)?.number ?? "Delivery",
    project_id: delivery.project_id,
    after_data: { status: delivery.status, received_date: delivery.received_date },
  });
  revalidatePO(delivery.project_id, delivery.po_id);
  await flushPersistence(null);
  return { ok: true as const, delivery };
}

export async function procurementMetaAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  const projects = filterVisibleProjects(
    session,
    listProjects().filter((p) => p.org_id === session.org_id)
  ).map((p) => ({ id: p.id, name: p.name, code: p.code }));
  return {
    suppliers: listSuppliers(),
    codes: listCostCodes(),
    usdRate: getDefaultFx("USD"),
    projects,
    defaultProjectId: projects[0]?.id ?? "",
    tasks: projects.flatMap((p) =>
      listTasks(p.id).map((t) => ({ id: t.id, title: t.title, project_id: p.id }))
    ),
  };
}
