import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { adjustCommitted, listCostCodes, requireCostCode } from "@/modules/budget/store";
import { companyDisplayName } from "@/modules/directory/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import { tzDateIso } from "@/lib/schedule/progress";
import { isComplete } from "@/modules/tasks/overdue";
import { flagAtRiskEpisode, getTask, listTasks, updateTask } from "@/modules/tasks/store";
import { formatDate } from "@/lib/format";
import { emitDomainEvent } from "@/lib/events/store";
import { memoryRepo } from "@/lib/persistence/repo";
import {
  markSeeded,
  nextSequence,
  persistGlobal,
  persistentArray,
  skipDemoSeed,
  touch,
} from "@/lib/persistence/state";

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
  /** Read-model cache; write via purchase_request_items. */
  items: PurchaseRequestItem[];
  created_at: string;
  updated_at?: string | null;
};

export type PurchaseRequestItem = {
  id: string;
  pr_id: string;
  description: string;
  qty: number;
  unit: string;
  cost_code_id: string;
  est_unit_price_base: number;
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
  /** Read-model cache; write via purchase_order_lines. */
  lines: PoLineItem[];
  /** Read-model cache; write via po_task_links / setPoTaskLinks. */
  task_ids: string[];
  expected_delivery: string | null;
  total: number;
  total_base: number;
  created_at: string;
  submitted_at: string | null;
  /** Who asked for approval; told of the decision. */
  submitted_by?: string | null;
  approved_at: string | null;
  updated_at?: string | null;
};

export type PoLineItem = {
  id: string;
  po_id: string;
  description: string;
  qty: number;
  unit_price: number;
  cost_code_id: string;
  amount: number;
  amount_base: number;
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

/** First-class PO↔task join (3NF). Nested `task_ids[]` remains the UI aggregate. */
export type PoTaskLink = {
  id: string;
  org_id: string;
  po_id: string;
  task_id: string;
};

const prs: PurchaseRequest[] = persistentArray<PurchaseRequest>("purchase_requests", () => []);
const pos: PurchaseOrder[] = persistentArray<PurchaseOrder>("purchase_orders", () => []);
const purchaseRequestItems: PurchaseRequestItem[] = persistentArray<PurchaseRequestItem>(
  "purchase_request_items",
  () => []
);
const poLineItems: PoLineItem[] = persistentArray<PoLineItem>(
  "purchase_order_lines",
  () => []
);
const prItemRepo = memoryRepo(purchaseRequestItems, "purchase_request_items");
const poLineRepo = memoryRepo(poLineItems, "purchase_order_lines");
const prRepo = memoryRepo(prs, "purchase_requests");
const poRepo = memoryRepo(pos, "purchase_orders");
const rules: ApprovalRule[] = persistentArray<ApprovalRule>("approval_rules", () => [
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
]);
const approvals: Approval[] = persistentArray<Approval>("approvals", () => []);
const deliveries: Delivery[] = persistentArray<Delivery>("deliveries", () => []);
const poTaskLinks: PoTaskLink[] = persistentArray<PoTaskLink>("po_task_links", () => []);
const poTaskLinkRepo = memoryRepo(poTaskLinks, "po_task_links");

function replaceForParent<T>(
  rows: T[],
  parentKey: keyof T,
  parentId: string,
  next: T[]
) {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]![parentKey] === parentId) rows.splice(i, 1);
  }
  rows.push(...next);
}

export function listItemsForPR(prId: string) {
  return prItemRepo.list((i) => i.pr_id === prId);
}

export function listLinesForPO(poId: string) {
  return poLineRepo.list((l) => l.po_id === poId);
}

export function listTaskIdsForPO(poId: string) {
  return poTaskLinkRepo.list((l) => l.po_id === poId).map((l) => l.task_id);
}

export function listPoTaskLinks(poId?: string) {
  return poTaskLinkRepo.list(poId ? (l) => l.po_id === poId : undefined);
}

/** Sole writer for PO↔task association. */
export function setPoTaskLinks(poId: string, taskIds: string[]) {
  const po = poRepo.get(poId);
  if (!po) return [];
  const unique = [...new Set(taskIds.filter(Boolean))];
  replaceForParent(
    poTaskLinks,
    "po_id",
    poId,
    unique.map((task_id) => ({
      id: randomUUID(),
      org_id: po.org_id,
      po_id: poId,
      task_id,
    }))
  );
  po.task_ids = unique;
  persistGlobal().kick?.();
  emitDomainEvent({
    org_id: po.org_id,
    event_key: "procurement.po.linked_tasks",
    entity_type: "purchase_order",
    entity_id: poId,
    project_id: po.project_id,
    payload: { task_ids: unique },
  });
  return listPoTaskLinks(poId);
}

export function replacePoLines(
  poId: string,
  lines: Omit<PoLineItem, "po_id">[]
) {
  const po = poRepo.get(poId);
  if (!po) return [];
  replaceForParent(
    poLineItems,
    "po_id",
    poId,
    lines.map((l) => ({ ...l, po_id: poId }))
  );
  po.lines = listLinesForPO(poId);
  po.total = po.lines.reduce((s, l) => s + l.amount, 0);
  po.total_base = po.lines.reduce((s, l) => s + l.amount_base, 0);
  persistGlobal().kick?.();
  emitDomainEvent({
    org_id: po.org_id,
    event_key: "procurement.po.updated",
    entity_type: "purchase_order",
    entity_id: poId,
    project_id: po.project_id,
    payload: { line_ids: po.lines.map((l) => l.id) },
  });
  return po.lines;
}

export function getPRWithItems(id: string) {
  const pr = prRepo.get(id);
  if (!pr) return null;
  pr.items = listItemsForPR(id);
  return pr;
}

export function getPOWithLines(id: string) {
  const po = poRepo.get(id);
  if (!po) return null;
  po.lines = listLinesForPO(po.id);
  po.task_ids = listTaskIdsForPO(po.id);
  return po;
}

export function getPurchaseOrderDetail(id: string) {
  return getPOWithLines(id);
}

export function listPRs(projectId?: string) {
  const rows = prs.filter((p) => (projectId ? p.project_id === projectId : true));
  for (const pr of rows) pr.items = listItemsForPR(pr.id);
  return rows;
}

export function createPR(input: {
  org_id: string;
  project_id: string;
  title: string;
  requested_by: string;
  items: Omit<PurchaseRequestItem, "pr_id">[];
}) {
  for (const item of input.items) requireCostCode(item.cost_code_id);
  const row: PurchaseRequest = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    status: "draft",
    requested_by: input.requested_by,
    notes: "",
    items: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  prRepo.create(row);
  for (const item of input.items) {
    prItemRepo.create({
      ...item,
      id: item.id || randomUUID(),
      pr_id: row.id,
    });
  }
  row.items = listItemsForPR(row.id);
  persistGlobal().kick?.();
  return row;
}

export function submitPR(id: string) {
  const pr = prs.find((p) => p.id === id);
  if (!pr) return null;
  pr.status = "submitted";
  touch("purchase_requests");
  return pr;
}

/** Estimated value of a request in TT$; decides who may approve it. */
export function prTotal(pr: Pick<PurchaseRequest, "items">) {
  return pr.items.reduce((s, i) => s + i.qty * i.est_unit_price_base, 0);
}

export function decidePR(id: string, decision: "approved" | "rejected") {
  const pr = prs.find((p) => p.id === id);
  if (!pr || pr.status !== "submitted") return null;
  pr.status = decision;
  pr.updated_at = new Date().toISOString();
  touch("purchase_requests");
  return getPRWithItems(id);
}

export function updatePR(
  id: string,
  patch: {
    title?: string;
    notes?: string;
    items?: Omit<PurchaseRequestItem, "pr_id">[];
  }
) {
  const pr = prRepo.get(id);
  if (!pr) return null;
  prRepo.update(id, {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    updated_at: new Date().toISOString(),
  });
  if (patch.items) {
    replaceForParent(
      purchaseRequestItems,
      "pr_id",
      id,
      patch.items.map((item) => ({
        ...item,
        id: item.id || randomUUID(),
        pr_id: id,
      }))
    );
    touch("purchase_request_items");
  }
  persistGlobal().kick?.();
  return getPRWithItems(id);
}

/** Hard-delete a loose PR. Callers must check `prDeleteBlockReason` first. */
export function deletePR(id: string) {
  const pr = getPRWithItems(id);
  if (!pr) return null;
  for (const item of listItemsForPR(id)) prItemRepo.remove(item.id);
  prRepo.remove(id);
  persistGlobal().kick?.();
  dismissLinkedNotices({
    entityType: "purchase_request",
    entityId: id,
  });
  return pr;
}

export function listPOs(filters?: { project_id?: string; status?: string }) {
  const rows = pos.filter((p) => {
    if (filters?.project_id && p.project_id !== filters.project_id) return false;
    if (filters?.status && p.status !== filters.status) return false;
    return true;
  });
  for (const po of rows) {
    po.lines = listLinesForPO(po.id);
    po.task_ids = listTaskIdsForPO(po.id);
  }
  return rows;
}

export function getPO(id: string) {
  return getPOWithLines(id);
}

export function createPO(input: {
  org_id: string;
  project_id: string;
  supplier_id: string;
  currency: "TTD" | "USD";
  fx_rate: number;
  lines: Omit<PoLineItem, "id" | "po_id" | "amount" | "amount_base">[];
  task_ids: string[];
  expected_delivery?: string | null;
  pr_id?: string | null;
}) {
  if (!input.lines.length) throw new Error("Add at least one PO line.");
  for (const l of input.lines) requireCostCode(l.cost_code_id);
  const row: PurchaseOrder = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    pr_id: input.pr_id ?? null,
    supplier_id: input.supplier_id,
    number: `PO-${String(nextSequence("procurement.po")).padStart(4, "0")}`,
    status: "draft",
    currency: input.currency,
    fx_rate: input.fx_rate,
    lines: [],
    task_ids: [],
    expected_delivery: input.expected_delivery ?? null,
    total: 0,
    total_base: 0,
    created_at: new Date().toISOString(),
    submitted_at: null,
    approved_at: null,
    updated_at: new Date().toISOString(),
  };
  poRepo.create(row);
  replacePoLines(
    row.id,
    input.lines.map((l) => {
      const amount = l.qty * l.unit_price;
      return {
        id: randomUUID(),
        description: l.description,
        qty: l.qty,
        unit_price: l.unit_price,
        cost_code_id: l.cost_code_id,
        amount,
        amount_base: amount * input.fx_rate,
      };
    })
  );
  setPoTaskLinks(row.id, input.task_ids);
  if (input.pr_id) {
    const pr = prRepo.get(input.pr_id);
    if (pr) pr.status = "converted";
  }
  persistGlobal().kick?.();
  return getPOWithLines(row.id)!;
}

export function updatePO(
  id: string,
  patch: {
    supplier_id?: string;
    expected_delivery?: string | null;
    lines?: Omit<PoLineItem, "id" | "po_id" | "amount" | "amount_base">[];
    task_ids?: string[];
  }
) {
  const po = poRepo.get(id);
  if (!po) return null;
  poRepo.update(id, {
    ...(patch.supplier_id !== undefined ? { supplier_id: patch.supplier_id } : {}),
    ...(patch.expected_delivery !== undefined
      ? { expected_delivery: patch.expected_delivery }
      : {}),
    updated_at: new Date().toISOString(),
  });
  if (patch.lines) {
    const fx = po.fx_rate;
    replacePoLines(
      id,
      patch.lines.map((l) => {
        const amount = l.qty * l.unit_price;
        return {
          id: randomUUID(),
          description: l.description,
          qty: l.qty,
          unit_price: l.unit_price,
          cost_code_id: l.cost_code_id,
          amount,
          amount_base: amount * fx,
        };
      })
    );
  }
  if (patch.task_ids) setPoTaskLinks(id, patch.task_ids);
  const next = getPOWithLines(id);
  if (next) {
    const pending = approvals.find(
      (a) =>
        a.entity_type === "purchase_order" &&
        a.entity_id === id &&
        (a.status === "pending" || a.status === "escalated")
    );
    if (pending) {
      pending.amount_base = next.total_base;
      if (pending.status === "pending") {
        pending.assignee_role = approvalRuleFor(next.total_base).approver_role;
      }
    }
  }
  persistGlobal().kick?.();
  return next;
}

/** Hard-delete an uncommitted PO. Callers must check `poDeleteBlockReason` first. */
export function deletePO(id: string) {
  const po = getPOWithLines(id);
  if (!po) return null;
  for (const line of listLinesForPO(id)) poLineRepo.remove(line.id);
  for (const link of listPoTaskLinks(id)) poTaskLinkRepo.remove(link.id);
  const deliveryIds: string[] = [];
  for (let i = deliveries.length - 1; i >= 0; i--) {
    if (deliveries[i]!.po_id === id) {
      deliveryIds.push(deliveries[i]!.id);
      deliveries.splice(i, 1);
    }
  }
  for (let i = approvals.length - 1; i >= 0; i--) {
    if (
      approvals[i]!.entity_type === "purchase_order" &&
      approvals[i]!.entity_id === id
    ) {
      approvals.splice(i, 1);
    }
  }
  if (po.pr_id) {
    const pr = prRepo.get(po.pr_id);
    if (pr && pr.status === "converted") {
      prRepo.update(pr.id, { status: "approved" });
    }
  }
  poRepo.remove(id);
  persistGlobal().kick?.();
  dismissLinkedNotices({
    entityType: "purchase_order",
    entityId: id,
  });
  for (const deliveryId of deliveryIds) {
    dismissLinkedNotices({ entityType: "delivery", entityId: deliveryId });
  }
  return po;
}

/** Copy flat PR items into independent PO line rows (no nested mutation). */
export function convertPRToPO(input: {
  pr_id: string;
  supplier_id: string;
  currency: "TTD" | "USD";
  fx_rate: number;
  task_ids?: string[];
  expected_delivery?: string | null;
}) {
  const pr = getPRWithItems(input.pr_id);
  if (!pr) throw new Error("PR not found.");
  if (!pr.items.length) throw new Error("Add at least one PR item.");
  return createPO({
    org_id: pr.org_id,
    project_id: pr.project_id,
    supplier_id: input.supplier_id,
    currency: input.currency,
    fx_rate: input.fx_rate,
    lines: pr.items.map((i) => ({
      // PO lines have no unit of their own.
      description: i.unit && i.unit !== "ea" ? `${i.description} (${i.unit})` : i.description,
      qty: i.qty,
      unit_price: i.est_unit_price_base / (input.fx_rate || 1),
      cost_code_id: i.cost_code_id,
    })),
    task_ids: input.task_ids ?? [],
    expected_delivery: input.expected_delivery ?? null,
    pr_id: pr.id,
  });
}

export function listApprovalRules() {
  return rules;
}

function approvalRuleFor(total: number) {
  return (
    rules.find(
      (r) =>
        total >= r.min_amount_base &&
        (r.max_amount_base == null || total <= r.max_amount_base)
    ) ?? rules[0]!
  );
}

export function submitPOForApproval(poId: string, submittedBy: string | null = null) {
  const po = getPO(poId);
  if (!po) return null;
  po.status = "pending_approval";
  po.submitted_at = new Date().toISOString();
  po.submitted_by = submittedBy;
  const rule = approvalRuleFor(po.total_base);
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
  touch("approvals");
  touch("purchase_orders");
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
  touch("approvals");
  touch("purchase_orders");
  const po = getPO(approval.entity_id);
  if (!po) return { approval, po: null };
  if (input.decision === "approved") {
    po.status = "approved";
    po.approved_at = approval.decided_at;
    for (const line of po.lines) {
      adjustCommitted(po.project_id, line.cost_code_id, line.amount_base);
    }
  } else {
    po.status = "rejected";
  }
  return { approval, po };
}

/** Pass approvals nobody decided in time to an Admin. Run by the daily job. */
export function escalateOverdueApprovals(now = Date.now()) {
  const escalated: Approval[] = [];
  for (const a of approvals) {
    if (a.status === "pending" && new Date(a.due_at).getTime() <= now) {
      a.status = "escalated";
      a.assignee_role = "Admin";
      escalated.push(a);
    }
  }
  if (escalated.length) touch("approvals");
  return escalated;
}

export function sendPO(poId: string, expected?: string | null) {
  const po = getPO(poId);
  if (!po || po.status !== "approved") return null;
  if (expected) po.expected_delivery = expected;
  // Without a date there is nothing to receive against, so nothing is sent.
  if (!po.expected_delivery) return null;
  po.status = "sent";
  scheduleDelivery(po, po.expected_delivery);
  touch("purchase_orders");
  return po;
}

function scheduleDelivery(po: PurchaseOrder, expected_date: string) {
  const row: Delivery = {
    id: randomUUID(),
    org_id: po.org_id,
    po_id: po.id,
    project_id: po.project_id,
    status: "scheduled",
    expected_date,
    received_date: null,
    notes: "",
    task_ids: [...po.task_ids],
  };
  deliveries.push(row);
  touch("deliveries");
  return row;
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
  // At-risk flag on the same task rows. Do not move dates, %, or status.
  for (const taskId of d.task_ids) {
    const task = getTask(taskId);
    if (!task || isComplete(task)) {
      continue;
    }
    updateTask(taskId, {
      at_risk: true,
      priority: task.priority === "critical" ? "critical" : "high",
    });
    // An At risk episode (1.46.0): the task panel asks for a back-on-track
    // date and the report lists it for the period.
    const po = getPO(d.po_id);
    flagAtRiskEpisode(task, {
      source: "late_delivery",
      note: `Late delivery${po?.number ? ` on ${po.number}` : ""}.`,
    });
  }
  touch("deliveries");
  persistGlobal().kick?.();
  return d;
}

/** Deliveries whose date has passed and nobody has recorded. */
export function overdueDeliveries(today = tzDateIso(new Date())) {
  return deliveries.filter((d) => d.status === "scheduled" && d.expected_date < today);
}

/** Came after its date, whether or not anyone marked it late at the time. */
export function deliveryWasLate(d: Delivery) {
  return d.status === "late" || (d.received_date != null && d.received_date > d.expected_date);
}

/**
 * Record what arrived. `rest_expected` = only part of it came: the rest is
 * scheduled as a new delivery and the order stays open.
 */
export function receiveDelivery(
  deliveryId: string,
  input: { received_date?: string; rest_expected?: string | null; notes?: string } = {}
) {
  const d = deliveries.find((x) => x.id === deliveryId);
  if (!d || (d.status !== "scheduled" && d.status !== "late")) return null;
  const part = Boolean(input.rest_expected);
  d.status = part ? "partial" : "received";
  d.received_date = input.received_date || tzDateIso(new Date());
  if (input.notes) d.notes = input.notes;
  const po = getPO(d.po_id);
  if (po) {
    if (input.rest_expected) scheduleDelivery(po, input.rest_expected);
    const open = deliveries.some(
      (x) => x.po_id === po.id && (x.status === "scheduled" || x.status === "late")
    );
    po.status = open ? "partially_received" : "received";
  }
  touch("deliveries");
  touch("purchase_orders");
  return d;
}

function esc(v: string | number) {
  return String(v).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  );
}

const money = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The order as the supplier sees it: preview, print and email. */
export function renderPoPdfHtml(po: PurchaseOrder, from = "EdgeProjects") {
  const supplier = companyDisplayName(po.supplier_id) ?? "Supplier";
  const cell = "border:1px solid #ccc;padding:8px;text-align:left";
  const num = "border:1px solid #ccc;padding:8px;text-align:right";
  return `<!DOCTYPE html><html><head><title>${esc(po.number)}</title></head>
  <body style="font-family:Arial,sans-serif;padding:32px;color:#111">
  <p style="margin:0;color:#555">${esc(from)}</p>
  <h1 style="margin:4px 0 16px">Purchase order ${esc(po.number)}</h1>
  <p>Supplier: ${esc(supplier)}<br/>
  Deliver by: ${po.expected_delivery ? esc(formatDate(po.expected_delivery)) : "to be agreed"}</p>
  <table style="width:100%;border-collapse:collapse"><thead><tr>
  <th style="${cell}">Item</th><th style="${num}">Quantity</th><th style="${num}">Unit price</th><th style="${num}">Amount</th></tr></thead>
  <tbody>${po.lines
    .map(
      (l) =>
        `<tr><td style="${cell}">${esc(l.description)}</td><td style="${num}">${esc(l.qty)}</td><td style="${num}">${money(l.unit_price)}</td><td style="${num}">${money(l.amount)}</td></tr>`
    )
    .join("")}</tbody></table>
  <p style="text-align:right"><strong>Total ${esc(po.currency)} ${money(po.total)}</strong></p>
  </body></html>`;
}

/** Seed a USD PO linked to a demo task for Done-when. First-empty DB only. */
export function ensureProcurementDemoSeed() {
  if (skipDemoSeed("demo.procurement-po")) return pos[0];
  if (pos.length > 0) {
    markSeeded("demo.procurement-po");
    return pos[0]!;
  }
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
  markSeeded("demo.procurement-po");
  return po;
}

/** The rate used on the latest US$ order, so it follows what people enter. */
export function getDefaultFx(currency: "TTD" | "USD") {
  if (currency === "TTD") return 1;
  let latest: PurchaseOrder | null = null;
  for (const po of pos) {
    if (po.currency === "USD" && po.fx_rate > 1 && (!latest || po.created_at > latest.created_at)) latest = po;
  }
  return latest?.fx_rate ?? 6.8;
}
