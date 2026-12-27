import "server-only";

import { listLocalUsers, type LocalUser } from "@/lib/auth/local-users";
import type { SessionPayload } from "@/lib/auth/session";
import { queueEmail } from "@/lib/email/send";
import { formatDate, formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { publicAppUrl } from "@/lib/install/config";
import { companyDisplayName } from "@/modules/directory/store";
import { pushNotification } from "@/modules/notifications/store";
import { lateDeliveryRecipientIds } from "@/modules/procurement/late-delivery";
import {
  escalateOverdueApprovals,
  getPO,
  markDeliveryLate,
  overdueDeliveries,
  prTotal,
  type Delivery,
  type PurchaseOrder,
  type PurchaseRequest,
} from "@/modules/procurement/store";
import { getProject, listProjectMembers } from "@/modules/projects/store";
import { getTask } from "@/modules/tasks/store";

type Notice = {
  title: string;
  body: string;
  event_key: string;
  entity_type: string;
  entity_id: string;
  project_id: string;
  href: string;
};

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** In the app and by email. */
async function tell(users: LocalUser[], n: Notice) {
  for (const u of users) {
    pushNotification({
      org_id: u.org_id,
      user_id: u.id,
      ...n,
      channels: ["in_app", "toast", "email"],
    });
    await queueEmail({
      org_id: u.org_id,
      to_email: u.email,
      to_name: u.full_name,
      subject: `[EdgeProjects] ${n.title}`,
      html: `<p><strong>${esc(n.title)}</strong></p><p>${esc(n.body)}</p><p><a href="${esc(`${publicAppUrl()}${n.href}`)}">Open it</a></p>`,
      template_key: n.event_key.replace(/\./g, "_"),
    });
  }
  return users.length;
}

/** People who may approve this amount on this project, except whoever asked. */
export function approversFor(input: {
  org_id: string;
  project_id: string;
  amount: number;
  except?: string | null;
}): LocalUser[] {
  return listLocalUsers().filter((u) => {
    if (u.org_id !== input.org_id || u.status !== "active" || u.id === input.except) return false;
    const as: SessionPayload = {
      sub: u.id,
      email: u.email,
      full_name: u.full_name,
      org_id: u.org_id,
      role_id: u.role_id,
      role_name: u.role_name,
      role_ids: u.role_ids,
      role_names: u.role_names,
      status: u.status,
      mfa_required: false,
      mfa_ok: true,
      sid: "",
      iat: 0,
      exp: 0,
    };
    return hasPermission(as, "procurement.approve", {
      amount: input.amount,
      projectId: input.project_id,
    });
  });
}

const projectName = (id: string) => getProject(id)?.name ?? "a project";

export function notifyPoSubmitted(po: PurchaseOrder) {
  return tell(
    approversFor({
      org_id: po.org_id,
      project_id: po.project_id,
      amount: po.total_base,
      except: po.submitted_by,
    }),
    {
      title: `${po.number} needs your approval`,
      body: `${formatMoney(po.total_base)} to ${companyDisplayName(po.supplier_id) ?? "a supplier"} for ${projectName(po.project_id)}.`,
      event_key: "po.submitted_for_approval",
      entity_type: "purchase_order",
      entity_id: po.id,
      project_id: po.project_id,
      href: "/procurement/approvals",
    }
  );
}

export function notifyPoDecided(po: PurchaseOrder, decision: "approved" | "rejected", by: string, reason?: string | null) {
  const asker = listLocalUsers().filter(
    (u) => u.id === po.submitted_by && u.id !== by && u.status === "active"
  );
  return tell(asker, {
    title: `${po.number} was ${decision}`,
    body: reason
      ? `Reason: ${reason}`
      : `${formatMoney(po.total_base)} to ${companyDisplayName(po.supplier_id) ?? "the supplier"}.`,
    event_key: decision === "approved" ? "po.approved" : "po.rejected",
    entity_type: "purchase_order",
    entity_id: po.id,
    project_id: po.project_id,
    href: `/procurement/orders/${po.id}`,
  });
}

export function notifyPrSubmitted(pr: PurchaseRequest) {
  const amount = prTotal(pr);
  return tell(
    approversFor({ org_id: pr.org_id, project_id: pr.project_id, amount, except: pr.requested_by }),
    {
      title: `Purchase request to approve: ${pr.title}`,
      body: `About ${formatMoney(amount)} for ${projectName(pr.project_id)}.`,
      event_key: "pr.submitted",
      entity_type: "purchase_request",
      entity_id: pr.id,
      project_id: pr.project_id,
      href: "/procurement/requests",
    }
  );
}

export function notifyPrDecided(pr: PurchaseRequest, decision: "approved" | "rejected", by: string) {
  const asker = listLocalUsers().filter(
    (u) => u.id === pr.requested_by && u.id !== by && u.status === "active"
  );
  return tell(asker, {
    title: `Purchase request ${decision}: ${pr.title}`,
    body: `For ${projectName(pr.project_id)}.`,
    event_key: `pr.${decision}`,
    entity_type: "purchase_request",
    entity_id: pr.id,
    project_id: pr.project_id,
    href: "/procurement/requests",
  });
}

export function notifyDeliveryLate(d: Delivery) {
  const users = listLocalUsers();
  const ids = new Set(
    lateDeliveryRecipientIds({
      members: listProjectMembers(d.project_id),
      users,
      assigneeIds: d.task_ids.map((id) => getTask(id)?.assignee_id),
    })
  );
  const po = getPO(d.po_id);
  const tasks = d.task_ids.length;
  return tell(
    users.filter((u) => ids.has(u.id) && u.status === "active"),
    {
      title: `Late delivery${po ? ` on ${po.number}` : ""}`,
      body: `It was due ${formatDate(d.expected_date)}.${
        tasks ? ` ${tasks} linked task${tasks === 1 ? " is" : "s are"} now marked at risk. Dates and % complete did not change.` : ""
      }`,
      event_key: "delivery.late",
      entity_type: "delivery",
      entity_id: d.id,
      project_id: d.project_id,
      href: "/procurement/deliveries",
    }
  );
}

/** Rows `runProcurementDaily` reads or writes. */
export const PROCUREMENT_DAILY_COLLECTIONS = [
  "approvals",
  "purchase_orders",
  "purchase_order_lines",
  "po_task_links",
  "deliveries",
  "companies",
  "tasks",
  "task_risk_episodes",
  "task_status_updates",
  "projects",
  "project_members",
  "users",
  "notifications",
];

/** Every morning: mark missed deliveries late, pass undecided approvals to an Admin. */
export async function runProcurementDaily(now = new Date()) {
  const late = overdueDeliveries();
  for (const d of late) {
    markDeliveryLate(d.id);
    await notifyDeliveryLate(d);
  }
  const escalated = escalateOverdueApprovals(now.getTime());
  for (const a of escalated) {
    const po = getPO(a.entity_id);
    if (!po) continue;
    const admins = approversFor({
      org_id: a.org_id,
      project_id: po.project_id,
      amount: a.amount_base,
    }).filter((u) => (u.role_names?.length ? u.role_names : [u.role_name]).includes("Admin"));
    await tell(admins, {
      title: `${po.number} is still waiting for approval`,
      body: `Nobody decided by ${formatDate(a.due_at, { withTime: true })}, so it has come to you: ${formatMoney(a.amount_base)} for ${projectName(po.project_id)}.`,
      event_key: "po.escalated",
      entity_type: "purchase_order",
      entity_id: po.id,
      project_id: po.project_id,
      href: "/procurement/approvals",
    });
  }
  return { late: late.length, escalated: escalated.length };
}
