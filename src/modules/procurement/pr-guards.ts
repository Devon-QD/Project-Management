import { listCostEntries } from "@/modules/budget/cost-entries";
import { COMMITTED_PO_STATUSES } from "@/modules/budget/ledger";
import { listPackages } from "@/modules/procurement/packages/store";
import {
  getPRWithItems,
  listApprovals,
  listPOs,
  type PurchaseOrder,
  type PurchaseRequest,
} from "@/modules/procurement/store";

const ACTIVE_PO_STATUSES = new Set<PurchaseOrder["status"]>([
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "partially_received",
  "received",
]);

const ACTIVE_PACKAGE_STATUSES = new Set(["draft", "active", "awarded"]);
const COMMITTED = new Set<string>(COMMITTED_PO_STATUSES);
const APPROVAL_IN_FLIGHT = new Set(["pending", "escalated"]);

export type PrLink = {
  kind: "po" | "package" | "approval" | "cost";
  label: string;
};

function linkedPos(prId: string) {
  return listPOs().filter(
    (p) => p.pr_id === prId && ACTIVE_PO_STATUSES.has(p.status)
  );
}

function linkedPackages(_pr: PurchaseRequest, pos: PurchaseOrder[]) {
  const taskIds = new Set(pos.flatMap((p) => p.task_ids));
  if (!taskIds.size) return [];
  return listPackages(_pr.project_id).filter(
    (pkg) =>
      ACTIVE_PACKAGE_STATUSES.has(pkg.status) &&
      Boolean(pkg.task_id && taskIds.has(pkg.task_id))
  );
}

export function prAttachmentLinks(prId: string): PrLink[] {
  const pr = getPRWithItems(prId);
  if (!pr) return [];
  const pos = linkedPos(prId);
  const links: PrLink[] = [];

  for (const po of pos) {
    if (COMMITTED.has(po.status)) {
      links.push({
        kind: "po",
        label: `committed purchase order ${po.number}`,
      });
    } else {
      links.push({ kind: "po", label: `purchase order ${po.number}` });
    }
    if (po.status === "pending_approval") {
      links.push({
        kind: "approval",
        label: `approval in flight for ${po.number}`,
      });
    }
  }

  for (const a of listApprovals()) {
    if (!APPROVAL_IN_FLIGHT.has(a.status)) continue;
    if (a.entity_type !== "purchase_order") continue;
    const po = pos.find((p) => p.id === a.entity_id);
    if (!po) continue;
    if (
      links.some(
        (l) => l.kind === "approval" && l.label.includes(po.number)
      )
    ) {
      continue;
    }
    links.push({
      kind: "approval",
      label: `approval in flight for ${po.number}`,
    });
  }

  for (const po of pos) {
    const costs = listCostEntries(po.project_id).filter(
      (e) => e.po_id === po.id
    );
    if (costs.length) {
      links.push({
        kind: "cost",
        label: `posted cost on ${po.number}`,
      });
    }
  }

  for (const pkg of linkedPackages(pr, pos)) {
    links.push({
      kind: "package",
      label: `procurement package “${pkg.title}”`,
    });
  }

  return links;
}

export function prDeleteBlockReason(prId: string): string | null {
  const links = prAttachmentLinks(prId);
  if (!links.length) return null;
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const l of links) {
    if (seen.has(l.label)) continue;
    seen.add(l.label);
    parts.push(l.label);
  }
  if (!parts.length) return null;
  const body =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join("; ")} and ${parts[parts.length - 1]}`;
  return `This purchase request is linked to ${body}.`;
}

export function prUpdateBlockReason(prId: string): string | null {
  return prDeleteBlockReason(prId);
}
