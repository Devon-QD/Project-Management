import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { listCostCodes } from "@/modules/budget/store";
import { adjustCommitted } from "@/modules/budget/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import { applySupplierMetrics } from "@/modules/procurement/suppliers/store";
import { getTask, listTasks, updateTask } from "@/modules/tasks/store";

export type Money = {
  amount: number;
  currency: "TTD" | "USD";
  fx_rate: number; // to TTD
  amount_base: number;
};

export type PurchaseRequest = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "converted";
  requested_by: string;
  notes: string;
  items: {
    id: string;
    description: string;
    qty: number;
    unit: string;
    cost_code_id: string;
    est_unit_price_base: number;
  }[];
  created_at: string;
};

export type PurchaseOrder = {
  id: string;
  org_id: string;
  project_id: string;
  pr_id: string | null;
  supplier_id: string;
  number: string;
  status:
    | "draft"
    | "pending_approval"
    | "approved"
    | "rejected"
    | "sent"
    | "partially_received"
    | "received"
    | "cancelled";
  currency: "TTD" | "USD";
  fx_rate: number;
  lines: {
    id: string;
    description: string;
    qty: number;
    unit_price: number;
    cost_code_id: string;
    amount: number;
    amount_base: number;
  }[];
  task_ids: string[];
  expected_delivery: string | null;
  total: number;
  total_base: number;
  created_at: string;
  submitted_at: string | null;
  approved_at: string | null;
};

export type ApprovalRule = {
  id: string;
  org_id: string;
  name: string;
  min_amount_base: number;
  max_amount_base: number | null;
  approver_role: string;
  escalate_after_hours: number;
};

export type Approval = {
  id: string;
  org_id: string;
  entity_type: "purchase_order";
  entity_id: string;
  status: "pending" | "approved" | "rejected" | "escalated";
  assignee_role: string;
  amount_base: number;
  due_at: string;
  decided_at: string | null;
  decided_by: string | null;
  comment: string | null;
};

export type Delivery = {
  id: string;
  org_id: string;
  po_id: string;
  project_id: string;
  status: "scheduled" | "received" | "late" | "partial";
  expected_date: string;
  received_date: string | null;
  notes: string;
  task_ids: string[];
};

const prs: PurchaseRequest[] = [];
const pos: PurchaseOrder[] = [];
const rules: ApprovalRule[] = [
  {
    id: "00000000-0000-4000-8000-000000000701",
    org_id: DEMO_ORG_ID,
    name: "PM up to 50k",
    min_amount_base: 0,
    max_amount_base: 50_000,
    approver_role: "Project Manager",
    escalate_after_hours: 48,
  },
  {
    id: "00000000-0000-4000-8000-000000000702",
    org_id: DEMO_ORG_ID,
    name: "Admin above 50k",
    min_amount_base: 50_000.01,
    max_amount_base: null,
    approver_role: "Admin",
    escalate_after_hours: 48,
  },
];
const approvals: Approval[] = [];
const deliveries: Delivery[] = [];
let poSeq = 1;

export function listPRs(projectId?: string) {
  return prs.filter((p) => (projectId ? p.project_id === projectId : true));
}

export function createPR(input: {
  org_id: string;
  project_id: string;
  title: string;
  requested_by: string;
  items: PurchaseRequest["items"];
}) {
  const row: PurchaseRequest = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    status: "draft",
    requested_by: input.requested_by,
    notes: "",
    items: input.items,
    created_at: new Date().toISOString(),
  };
  prs.push(row);
  return row;
}

export function submitPR(id: string) {
  const pr = prs.find((p) => p.id === id);
  if (!pr) return null;
  pr.status = "submitted";
  return pr;
}

export function listPOs(filters?: { project_id?: string; status?: string }) {
  return pos.filter((p) => {
    if (filters?.project_id && p.project_id !== filters.project_id) return false;
    if (filters?.status && p.status !== filters.status) return false;
    return true;
  });
}

export function getPO(id: string) {
  return pos.find((p) => p.id === id) ?? null;
}

export function createPO(input: {
  org_id: string;
  project_id: string;
  supplier_id: string;
  currency: "TTD" | "USD";
  fx_rate: number;
  lines: Omit<PurchaseOrder["lines"][number], "id" | "amount" | "amount_base">[];
  task_ids: string[];
  expected_delivery?: string | null;
  pr_id?: string | null;
}) {
  const lines = input.lines.map((l) => {
    const amount = l.qty * l.unit_price;
    return {
      id: randomUUID(),
      ...l,
      amount,
      amount_base: amount * input.fx_rate,
    };
  });
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const total_base = lines.reduce((s, l) => s + l.amount_base, 0);
  const row: PurchaseOrder = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    pr_id: input.pr_id ?? null,
    supplier_id: input.supplier_id,
    number: `PO-${String(poSeq++).padStart(4, "0")}`,
    status: "draft",
    currency: input.currency,
    fx_rate: input.fx_rate,
    lines,
    task_ids: input.task_ids,
    expected_delivery: input.expected_delivery ?? null,
    total,
    total_base,
    created_at: new Date().toISOString(),
    submitted_at: null,
    approved_at: null,
  };
  pos.push(row);
  if (input.pr_id) {
    const pr = prs.find((p) => p.id === input.pr_id);
    if (pr) pr.status = "converted";
  }
  return row;
}

export function listApprovalRules() {
  return rules;
}

export function submitPOForApproval(poId: string) {
  const po = getPO(poId);
  if (!po) return null;
  po.status = "pending_approval";
  po.submitted_at = new Date().toISOString();
  const rule =
    rules.find(
      (r) =>
        po.total_base >= r.min_amount_base &&
        (r.max_amount_base == null || po.total_base <= r.max_amount_base)
    ) ?? rules[0]!;
  const approval: Approval = {
    id: randomUUID(),
    org_id: po.org_id,
    entity_type: "purchase_order",
    entity_id: po.id,
    status: "pending",
    assignee_role: rule.approver_role,
    amount_base: po.total_base,
    due_at: new Date(
      Date.now() + rule.escalate_after_hours * 3600_000
    ).toISOString(),
    decided_at: null,
    decided_by: null,
    comment: null,
  };
  approvals.push(approval);
  return { po, approval, rule };
}

export function listApprovals(status?: Approval["status"]) {
  return approvals.filter((a) => (status ? a.status === status : true));
}

export function decideApproval(input: {
  approvalId: string;
  decision: "approved" | "rejected";
  actor_id: string;
  comment?: string;
}) {
  const approval = approvals.find((a) => a.id === input.approvalId);
  if (!approval) return null;
  approval.status = input.decision;
  approval.decided_at = new Date().toISOString();
  approval.decided_by = input.actor_id;
  approval.comment = input.comment ?? null;
  const po = getPO(approval.entity_id);
  if (!po) return { approval, po: null };
  if (input.decision === "approved") {
    po.status = "approved";
    po.approved_at = approval.decided_at;
    for (const line of po.lines) {
      adjustCommitted(po.project_id, line.cost_code_id, line.amount_base);
    }
    applySupplierMetrics(po.supplier_id, {
      open_pos: (listPOs().filter(
        (p) =>
          p.supplier_id === po.supplier_id &&
          ["approved", "sent", "partially_received"].includes(p.status)
      ).length || 0) + 1,
      spend_base:
        (listSuppliers().find((s) => s.id === po.supplier_id)?.scorecard
          .spend_base ?? 0) + po.total_base,
    });
  } else {
    po.status = "rejected";
  }
  return { approval, po };
}

/** Escalate pending approvals past due_at (simulates 48h job). */
export function escalateOverdueApprovals(now = Date.now()) {
  const escalated: Approval[] = [];
  for (const a of approvals) {
    if (a.status === "pending" && new Date(a.due_at).getTime() <= now) {
      a.status = "escalated";
      a.assignee_role = "Admin";
      escalated.push(a);
    }
  }
  return escalated;
}

export function sendPO(poId: string) {
  const po = getPO(poId);
  if (!po || po.status !== "approved") return null;
  po.status = "sent";
  if (po.expected_delivery) {
    deliveries.push({
      id: randomUUID(),
      org_id: po.org_id,
      po_id: po.id,
      project_id: po.project_id,
      status: "scheduled",
      expected_date: po.expected_delivery,
      received_date: null,
      notes: "",
      task_ids: [...po.task_ids],
    });
  }
  return po;
}

export function listDeliveries(projectId?: string) {
  return deliveries.filter((d) =>
    projectId ? d.project_id === projectId : true
  );
}

export function markDeliveryLate(deliveryId: string) {
  const d = deliveries.find((x) => x.id === deliveryId);
  if (!d) return null;
  d.status = "late";
  // Flag linked tasks amber via progress/status hint — use blocked for risk
  for (const taskId of d.task_ids) {
    const task = getTask(taskId);
    if (task && task.status !== "done") {
      updateTask(taskId, { priority: "high" });
    }
  }
  const po = getPO(d.po_id);
  if (po) {
    const supplier = listSuppliers().find((s) => s.id === po.supplier_id);
    applySupplierMetrics(po.supplier_id, {
      late_deliveries: (supplier?.scorecard.late_deliveries ?? 0) + 1,
      on_time_pct: Math.max(50, (supplier?.scorecard.on_time_pct ?? 90) - 5),
    });
  }
  return d;
}

export function receiveDelivery(deliveryId: string) {
  const d = deliveries.find((x) => x.id === deliveryId);
  if (!d) return null;
  d.status = "received";
  d.received_date = new Date().toISOString().slice(0, 10);
  const po = getPO(d.po_id);
  if (po) po.status = "received";
  return d;
}

export function renderPoPdfHtml(po: PurchaseOrder) {
  const supplier = listSuppliers().find((s) => s.id === po.supplier_id);
  const codes = listCostCodes();
  return `<!DOCTYPE html><html><head><title>${po.number}</title>
  <style>body{font-family:Georgia,serif;padding:32px}table{width:100%;border-collapse:collapse}
  th,td{border:1px solid #ccc;padding:8px;text-align:left}</style></head><body>
  <h1>PM-TU · ${po.number}</h1>
  <p>Supplier: ${supplier?.name ?? po.supplier_id}<br/>
  Currency: ${po.currency} @ FX ${po.fx_rate}<br/>
  Expected: ${po.expected_delivery ?? "—"}</p>
  <table><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Code</th><th>Amount</th></tr></thead>
  <tbody>${po.lines
    .map(
      (l) =>
        `<tr><td>${l.description}</td><td>${l.qty}</td><td>${l.unit_price}</td><td>${
          codes.find((c) => c.id === l.cost_code_id)?.code ?? ""
        }</td><td>${l.amount.toFixed(2)}</td></tr>`
    )
    .join("")}</tbody></table>
  <p><strong>Total ${po.currency}: ${po.total.toFixed(2)}</strong>
  · TT$ ${po.total_base.toFixed(2)}</p>
  <p>Linked tasks: ${po.task_ids.join(", ") || "none"}</p>
  </body></html>`;
}

/** Seed a USD PO linked to a demo task for Done-when. */
export function ensureProcurementDemoSeed() {
  if (pos.length > 0) return pos[0]!;
  const suppliers = listSuppliers();
  const supplier = suppliers[0]!;
  const codes = listCostCodes();
  const tasks = listTasks(DEMO_PROJECT_ID);
  const task = tasks[1] ?? tasks[0];
  const po = createPO({
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    supplier_id: supplier.id,
    currency: "USD",
    fx_rate: 6.8,
    lines: [
      {
        description: "Structural steel sections",
        qty: 12,
        unit_price: 850,
        cost_code_id: codes.find((c) => c.code === "05-100")?.id ?? codes[0]!.id,
      },
    ],
    task_ids: task ? [task.id] : [],
    expected_delivery: "2026-01-20",
  });
  return po;
}

export function getDefaultFx(currency: "TTD" | "USD") {
  return currency === "TTD" ? 1 : 6.8;
}
