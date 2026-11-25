"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { queueEmail } from "@/lib/email/send";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listCostCodes } from "@/modules/budget/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { pushNotification } from "@/modules/notifications/store";
import { listProjectMembers } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import {
  createPO,
  createPR,
  decideApproval,
  ensureProcurementDemoSeed,
  escalateOverdueApprovals,
  getDefaultFx,
  getPO,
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
} from "@/modules/procurement/store";

function boot() {
  ensureDemoSeed();
  ensureProcurementDemoSeed();
}

export async function listPRsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  return listPRs();
}

export async function createPRAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "procurement.create");
  boot();
  const codes = listCostCodes();
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const qty = Number(formData.get("qty") ?? 1);
  if (!title || !description) return { ok: false as const, error: "Invalid" };
  const pr = createPR({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
    title,
    requested_by: session.sub,
    items: [
      {
        id: randomUUID(),
        description,
        qty,
        unit: "ea",
        cost_code_id: codes[0]!.id,
        est_unit_price_base: Number(formData.get("est_price") ?? 1000),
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
  return { ok: true as const, pr };
}

export async function listPOsAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  return listPOs().map((po) => ({
    ...po,
    supplier: listSuppliers().find((s) => s.id === po.supplier_id) ?? null,
  }));
}

export async function createPOAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "procurement.create");
  boot();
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
  const fx = getDefaultFx(parsed.data.currency);
  const po = createPO({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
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
  return { ok: true as const, po };
}

export async function submitPOAction(poId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.create");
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
    approvals: listApprovals(),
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
  return listDeliveries().map((d) => ({
    ...d,
    po: getPO(d.po_id),
  }));
}

export async function markLateAction(deliveryId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.edit");
  const delivery = markDeliveryLate(deliveryId);
  if (!delivery) return { ok: false as const, error: "not_found" };

  const members = listProjectMembers(delivery.project_id);
  const users = listLocalUsers();
  for (const m of members) {
    const u = users.find((x) => x.id === m.user_id);
    if (!u) continue;
    if (
      u.role_name !== "Project Manager" &&
      u.role_name !== "Procurement Officer" &&
      u.role_name !== "Admin"
    ) {
      continue;
    }
    pushNotification({
      org_id: session.org_id,
      user_id: u.id,
      title: "Late delivery 🟠",
      body: `Delivery late — linked tasks flagged high priority`,
      event_key: "delivery.late",
      project_id: delivery.project_id,
      entity_type: "delivery",
      entity_id: delivery.id,
      channels: ["in_app", "toast", "email"],
    });
    await queueEmail({
      org_id: session.org_id,
      to_email: u.email,
      to_name: u.full_name,
      subject: "[PM-TU] Late delivery alert",
      html: `<p>A delivery is late and linked tasks were flagged.</p>`,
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
  return {
    suppliers: listSuppliers(),
    codes: listCostCodes(),
    tasks: listTasks(DEMO_PROJECT_ID),
  };
}
