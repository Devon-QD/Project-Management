"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { queueEmail } from "@/lib/email/send";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import {
  filterVisibleByProjectId,
  filterVisibleProjects,
  isProjectVisibleTo,
} from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { flushPersistence, preparePgRequest } from "@/lib/persistence/sync";
import { getCostCode, listCostCodes } from "@/modules/budget/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { pushNotification } from "@/modules/notifications/store";
import { lateDeliveryRecipientIds } from "@/modules/procurement/late-delivery";
import { listProjectMembers, listProjects } from "@/modules/projects/store";
import { projectForSession } from "@/modules/projects/resolve";
import { getTask, listTasks } from "@/modules/tasks/store";
import { companyDisplayName } from "@/modules/directory/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import {
  convertPRToPO,
  createPO,
  createPR,
  decideApproval,
  deletePO,
  deletePR,
  ensureProcurementDemoSeed,
  escalateOverdueApprovals,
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
  const parsed = z
    .object({
      title: z.string().trim().min(1),
      description: z.string().trim().min(1),
      qty: z.coerce.number().positive(),
      unit: z.string().trim().min(1).max(20),
      est_price: z.coerce.number().nonnegative(),
      cost_code_id: z.string().min(1),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      qty: formData.get("qty") ?? 1,
      unit: String(formData.get("unit") ?? "ea") || "ea",
      est_price: formData.get("est_price") ?? 0,
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Fill in every field." };
  if (!getCostCode(parsed.data.cost_code_id))
    return { ok: false as const, error: "Choose a valid cost code." };
  const pr = createPR({
    org_id: session.org_id,
    project_id: project.id,
    title: parsed.data.title,
    requested_by: session.sub,
    items: [
      {
        id: randomUUID(),
        description: parsed.data.description,
        qty: parsed.data.qty,
        unit: parsed.data.unit,
        cost_code_id: parsed.data.cost_code_id,
        est_unit_price_base: parsed.data.est_price,
      },
    ],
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
  await requirePermission(session, "procurement.create");
  const pr = submitPR(id);
  if (!pr) return { ok: false as const, error: "not_found" };
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "pr.submitted",
    entity_type: "purchase_request",
    entity_id: pr.id,
    project_id: pr.project_id,
  });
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

async function requirePrMutate(
  session: Awaited<ReturnType<typeof requireSession>>
) {
  try {
    await requirePermission(session, "procurement.delete");
  } catch {
    await requirePermission(session, "procurement.create");
  }
}

export async function updatePRAction(formData: FormData) {
  const session = await requireSession();
  try {
    await requirePermission(session, "procurement.edit");
  } catch {
    await requirePermission(session, "procurement.create");
  }
  boot();
  await reloadSoT();
  const parsed = z
    .object({
      id: z.string().min(1),
      title: z.string().trim().min(1),
      description: z.string().trim().min(1),
      qty: z.coerce.number().positive(),
      unit: z.string().trim().min(1).max(20),
      est_price: z.coerce.number().nonnegative(),
      cost_code_id: z.string().min(1),
    })
    .safeParse({
      id: String(formData.get("id") ?? ""),
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      qty: formData.get("qty") ?? 1,
      unit: String(formData.get("unit") ?? "ea") || "ea",
      est_price: formData.get("est_price") ?? 0,
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Fill in every field." };
  if (!getCostCode(parsed.data.cost_code_id))
    return { ok: false as const, error: "Choose a valid cost code." };
  const existing = getPRWithItems(parsed.data.id);
  if (!existing) return { ok: false as const, error: "Purchase request not found." };
  if (isStaleStamp(existing.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ pr: existing });
  }
  const blocked = prUpdateBlockReason(existing.id);
  if (blocked) return { ok: false as const, error: blocked };
  const item = existing.items[0];
  const pr = updatePR(existing.id, {
    title: parsed.data.title,
    items: [
      {
        id: item?.id ?? randomUUID(),
        description: parsed.data.description,
        qty: parsed.data.qty,
        unit: parsed.data.unit,
        cost_code_id: parsed.data.cost_code_id,
        est_unit_price_base: parsed.data.est_price,
      },
    ],
  });
  if (!pr) return { ok: false as const, error: "Purchase request not found." };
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
  try {
    await requirePrMutate(session);
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to delete purchase requests.",
    };
  }
  boot();
  await reloadSoT();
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

export async function convertPRAction(prId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.create");
  boot();
  await reloadSoT();
  const pr = getPRWithItems(prId);
  if (!pr) return { ok: false as const, error: "Purchase request not found." };
  const blocked = prDeleteBlockReason(prId);
  if (blocked)
    return { ok: false as const, error: blocked };
  const supplier = listSuppliers()[0];
  if (!supplier) return { ok: false as const, error: "Add a supplier first." };
  const po = convertPRToPO({
    pr_id: pr.id,
    supplier_id: supplier.id,
    currency: "TTD",
    fx_rate: 1,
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
      description: z.string().min(1),
      qty: z.coerce.number().positive(),
      unit_price: z.coerce.number().nonnegative(),
      cost_code_id: z.string().min(1),
      task_id: z.string().optional(),
      expected_delivery: z.string().optional(),
    })
    .safeParse({
      supplier_id: String(formData.get("supplier_id") ?? ""),
      currency: String(formData.get("currency") ?? "USD"),
      description: String(formData.get("description") ?? ""),
      qty: formData.get("qty"),
      unit_price: formData.get("unit_price"),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      task_id: String(formData.get("task_id") ?? ""),
      expected_delivery: String(formData.get("expected_delivery") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  if (!getCostCode(parsed.data.cost_code_id))
    return { ok: false as const, error: "Choose a valid cost code." };
  const linkedTask = parsed.data.task_id ? getTask(parsed.data.task_id) : null;
  if (parsed.data.task_id && linkedTask?.project_id !== project.id)
    return { ok: false as const, error: "Linked task belongs to another project." };
  const fx = getDefaultFx(parsed.data.currency);
  const po = createPO({
    org_id: session.org_id,
    project_id: project.id,
    supplier_id: parsed.data.supplier_id,
    currency: parsed.data.currency,
    fx_rate: fx,
    lines: [
      {
        description: parsed.data.description,
        qty: parsed.data.qty,
        unit_price: parsed.data.unit_price,
        cost_code_id: parsed.data.cost_code_id,
      },
    ],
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
  session: Awaited<ReturnType<typeof requireSession>>
) {
  try {
    await requirePermission(session, "procurement.delete");
  } catch {
    await requirePermission(session, "procurement.create");
  }
}

export async function updatePOAction(formData: FormData) {
  const session = await requireSession();
  try {
    await requirePermission(session, "procurement.edit");
  } catch {
    await requirePermission(session, "procurement.create");
  }
  boot();
  await reloadSoT();
  const parsed = z
    .object({
      id: z.string().min(1),
      supplier_id: z.string().min(1),
      description: z.string().trim().min(1),
      qty: z.coerce.number().positive(),
      unit_price: z.coerce.number().nonnegative(),
      cost_code_id: z.string().min(1),
      task_id: z.string().optional(),
      expected_delivery: z.string().optional(),
    })
    .safeParse({
      id: String(formData.get("id") ?? ""),
      supplier_id: String(formData.get("supplier_id") ?? ""),
      description: String(formData.get("description") ?? ""),
      qty: formData.get("qty"),
      unit_price: formData.get("unit_price"),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      task_id: String(formData.get("task_id") ?? ""),
      expected_delivery: String(formData.get("expected_delivery") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Fill in every field." };
  if (!getCostCode(parsed.data.cost_code_id))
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
    lines: [
      {
        description: parsed.data.description,
        qty: parsed.data.qty,
        unit_price: parsed.data.unit_price,
        cost_code_id: parsed.data.cost_code_id,
      },
    ],
    task_ids: parsed.data.task_id ? [parsed.data.task_id] : [],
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
  try {
    await requirePoMutate(session);
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to delete purchase orders.",
    };
  }
  boot();
  await reloadSoT();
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
  await requirePermission(session, "procurement.create");
  boot();
  await reloadSoT();
  const result = submitPOForApproval(poId);
  if (!result) return { ok: false as const, error: "not_found" };
  const { addInRecordAlert } = await import("@/modules/announcements/store");
  addInRecordAlert({
    org_id: session.org_id,
    entity_type: "purchase_order",
    entity_id: poId,
    message: `Pending ${result.approval.assignee_role} approval · due ${new Date(result.approval.due_at).toLocaleString("en-TT", { timeZone: "America/Port_of_Spain" })}`,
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
  revalidatePO(result.po.project_id, poId);
  await flushPersistence(null);
  return { ok: true as const, ...result };
}

export async function getPOPdfAction(poId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  const po = getPO(poId);
  if (!po) return null;
  return { html: renderPoPdfHtml(po), number: po.number };
}

export async function listApprovalsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.approve");
  boot();
  return {
    approvals: listApprovals().filter((a) => {
      const po = getPO(a.entity_id);
      return po != null && isProjectVisibleTo(session, po.project_id);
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
  await requirePermission(session, "procurement.approve", {
    amount: listApprovals().find((a) => a.id === approvalId)?.amount_base,
  });
  const result = decideApproval({
    approvalId,
    decision,
    actor_id: session.sub,
    comment,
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
  return { ok: true as const, ...result };
}

export async function escalateApprovalsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.manage");
  // Force escalate as if 48h passed
  const escalated = escalateOverdueApprovals(Date.now() + 49 * 3600_000);
  return { ok: true as const, escalated };
}

export async function sendPOAction(poId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.edit");
  const po = sendPO(poId);
  if (!po) return { ok: false as const, error: "not_ready" };
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "po.sent",
    entity_type: "purchase_order",
    entity_id: po.id,
    project_id: po.project_id,
  });
  return { ok: true as const, po };
}

export async function listDeliveriesAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  return filterVisibleByProjectId(session, listDeliveries()).map((d) => ({
    ...d,
    po: getPO(d.po_id),
  }));
}

export async function markLateAction(deliveryId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.edit");
  const delivery = markDeliveryLate(deliveryId);
  if (!delivery) return { ok: false as const, error: "not_found" };
  await flushPersistence();

  const members = listProjectMembers(delivery.project_id);
  const users = listLocalUsers();
  const linked = delivery.task_ids.map((id) => getTask(id)).filter(Boolean);
  const recipientIds = lateDeliveryRecipientIds({
    members,
    users,
    assigneeIds: linked.map((t) => t?.assignee_id),
  });
  const href = `/projects/${delivery.project_id}/schedule`;
  for (const userId of recipientIds) {
    const u = users.find((x) => x.id === userId);
    if (!u) continue;
    pushNotification({
      org_id: session.org_id,
      user_id: u.id,
      title: "Late delivery — tasks at risk",
      body: `Linked tasks marked at-risk. Dates and % unchanged.`,
      event_key: "delivery.late",
      project_id: delivery.project_id,
      entity_type: "delivery",
      entity_id: delivery.id,
      href,
      channels: ["in_app", "toast", "email"],
    });
    await queueEmail({
      org_id: session.org_id,
      to_email: u.email,
      to_name: u.full_name,
      subject: "[EdgeProjects] Late delivery — tasks at risk",
      html: `<p>A delivery is late. Linked schedule tasks are marked at-risk. Dates and percent complete were not changed.</p>`,
      template_key: "delivery_late",
    });
  }
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "delivery.late",
    entity_type: "delivery",
    entity_id: delivery.id,
    project_id: delivery.project_id,
  });
  return { ok: true as const, delivery };
}

export async function receiveDeliveryAction(deliveryId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.edit");
  const delivery = receiveDelivery(deliveryId);
  if (!delivery) return { ok: false as const, error: "not_found" };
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
    projects,
    defaultProjectId: projects[0]?.id ?? "",
    tasks: projects.flatMap((p) =>
      listTasks(p.id).map((t) => ({ id: t.id, title: t.title, project_id: p.id }))
    ),
  };
}
